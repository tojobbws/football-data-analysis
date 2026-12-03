/**
 * Dry check of the current Hybrid AI v2.1.1 code on past fixtures: rebuilds each input with collectHybridInput at the
 * stored DAILY decision time (exactly what the job would build now), asks the AI HYBRID_VOTES times with the v2.1.1
 * decider, validator and feedback retry, and compares the majority with the stored decision. Writes NOTHING to the
 * database. The first API error stops the run (no calls after the credit runs out).
 *
 *   npx tsx scripts/research/hybrid-v211-dry-check.ts --home "Real Sociedad" --away "Real Madrid" --date 2026-12-02 [--no-ai]
 *   npx tsx scripts/research/hybrid-v211-dry-check.ts --day 2026-12-03 [--out answers.json] [--no-ai]
 *     --day: every fixture with a DAILY decision in pick day D (14:00 Thai D → 14:00 D+1)
 */
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import {
  createOpenAIHybridDeciderV21,
  HYBRID_MAX_ATTEMPTS,
  HYBRID_SYSTEM_PROMPT_V211,
  HYBRID_VOTES,
  locateViolations,
  majorityVote,
  retryFeedbackV21,
  validateHybridOutputV211,
} from '@fp/ai';
import { createPgDb, Repository, type JobContext } from '@fp/database';
import { loadDotEnvFile, loadEnv } from '@fp/shared';
import { collectHybridInput, hybridOpenAIModel } from '../../workers/analysis/src/hybrid-job.js';

const { values } = parseArgs({
  options: { home: { type: 'string' }, away: { type: 'string' }, date: { type: 'string' }, day: { type: 'string' }, out: { type: 'string' }, 'no-ai': { type: 'boolean', default: false } },
});
loadDotEnvFile();
const env = loadEnv();
const db = createPgDb(env.DATABASE_URL!, { max: 2 });
const repo = new Repository(db);
const ctx = { env, db, repo, log: { info: () => {}, warn: console.warn, error: console.error, debug: () => {} } } as unknown as JobContext;
const single = !values.day;

const COLS = `f.id, f.league_id, f.kickoff_at, f.home_team_id, f.away_team_id, th.name home, ta.name away, l.name league,
  h.decided_at, h.side, h.status, h.prompt_version, h.summary_th, h.votes`;
const { rows } = values.day
  ? await db.query<Record<string, any>>(
      `select ${COLS} from (
         select distinct on (fixture_id) * from hybrid_decisions
          where publish_round = 'DAILY' and decided_at >= ($1::date + time '07:00') at time zone 'UTC' and decided_at < ($1::date + 1 + time '07:00') at time zone 'UTC'
          order by fixture_id, decided_at desc, id desc) h
       join fixtures f on f.id = h.fixture_id join teams th on th.id = f.home_team_id join teams ta on ta.id = f.away_team_id join leagues l on l.id = f.league_id
       order by f.kickoff_at, f.id`,
      [values.day],
    )
  : await db.query<Record<string, any>>(
      `select ${COLS}
         from fixtures f join teams th on th.id = f.home_team_id join teams ta on ta.id = f.away_team_id join leagues l on l.id = f.league_id
         left join lateral (select * from hybrid_decisions d where d.fixture_id = f.id and d.publish_round = 'DAILY' order by decided_at desc, id desc limit 1) h on true
        where th.name = $1 and ta.name = $2 and f.kickoff_at::date between $3::date - 1 and $3::date + 1`,
      [values.home, values.away, values.date],
    );
if (!rows.length) throw new Error('no fixture found');

const decider = values['no-ai'] ? null : createOpenAIHybridDeciderV21({ apiKey: env.OPENAI_API_KEY!, model: hybridOpenAIModel(env)!, system: HYBRID_SYSTEM_PROMPT_V211 });
const storedVotes = (r: Record<string, any>) => (Array.isArray(r.votes) ? (r.votes as any[]).map((v) => v.side ?? v.status ?? null) : null);
const report: Array<Record<string, unknown>> = [];
const answers: Array<Record<string, unknown>> = [];
let calls = 0;

for (const r of rows) {
  const now = r.decided_at ? new Date(r.decided_at) : new Date(new Date(r.kickoff_at).getTime() - 6 * 3_600_000);
  const f = { id: Number(r.id), leagueId: Number(r.league_id), kickoffAt: new Date(r.kickoff_at), homeTeamId: Number(r.home_team_id), awayTeamId: Number(r.away_team_id) };
  const { input, options, cutoffWarnings } = await collectHybridInput(ctx, f, 'DAILY', now, { inputV2: true, v20: true, version: 'v2.1.1' });
  if (single) {
    const c = input.comparison as Record<string, any>;
    console.log(`fixture ${f.id} kickoff ${f.kickoffAt.toISOString()} · stored DAILY decision ${now.toISOString()} ${r.prompt_version ?? ''} ${r.status ?? ''} → ${r.side ?? '-'}`);
    console.log(`stored votes: ${JSON.stringify(storedVotes(r))}\nstored summary_th: ${r.summary_th}`);
    console.log(`\nrebuilt · ${JSON.stringify(input).length} chars · cutoff warnings ${JSON.stringify(cutoffWarnings)} · api_football_prediction present: ${'api_football_prediction' in input}`);
    console.log(`comparison.last_5.vs_closing_market ${JSON.stringify(c.last_5?.vs_closing_market)}`);
    console.log(`comparison.last_10.vs_closing_market ${JSON.stringify(c.last_10?.vs_closing_market)}`);
    console.log(`comparison.rest_days ${JSON.stringify(c.rest_days)} · matches_last_7_days ${JSON.stringify(c.matches_last_7_days)} · avg_starter_minutes_last_7_days ${JSON.stringify(c.avg_starter_minutes_last_7_days)}`);
    console.log(`market.movement.since_opening ${JSON.stringify((input.market as any).movement?.since_opening)}`);
    console.log(`options ${JSON.stringify(options.map((o) => [o.side, o.line, o.odds]))}`);
  }
  const row: Record<string, unknown> = { match: `${r.home} v ${r.away}`, league: r.league, stored: r.side ?? r.status ?? '-', storedVotes: (storedVotes(r) ?? []).join('/') };
  if (!decider || !options.length) {
    report.push({ ...row, note: options.length ? 'no-ai' : 'no options' });
    continue;
  }
  const sides: Array<string | null> = [];
  let firstRejections = 0;
  try {
    for (let vote = 1; vote <= HYBRID_VOTES; vote++) {
      let previous: unknown = null;
      let feedback: string | null = null;
      let side: string | null = null;
      for (let attempt = 1; attempt <= HYBRID_MAX_ATTEMPTS; attempt++) {
        calls++;
        const res = feedback ? await decider.retry(input, previous, feedback) : await decider.decide(input);
        const v = validateHybridOutputV211(res.output, input, options);
        const out = res.output as Record<string, any> | null;
        answers.push({ fixture: f.id, match: row.match, vote, attempt, ok: v.ok, side: v.ok ? v.decision!.side : null, confidence: v.ok ? v.decision!.confidence : null, violations: v.violations, summary_th: out?.summary_th, market_comparison_th: out?.market_comparison_th, supporting_evidence: out?.supporting_evidence });
        if (single) {
          console.log(`\n--- vote ${vote} attempt ${attempt}: ${v.ok ? `OK → ${v.decision!.side} ${v.decision!.confidence ?? ''}` : `REJECTED ${v.violations.join('; ')}`}`);
          if (out) console.log(`summary_th: ${out.summary_th}\nmarket_comparison_th: ${out.market_comparison_th}\nsupporting_evidence: ${JSON.stringify(out.supporting_evidence)}`);
        }
        if (v.ok) {
          side = v.decision!.side;
          break;
        }
        if (attempt === 1) firstRejections++;
        previous = res.output;
        feedback = retryFeedbackV21(locateViolations(res.output, input, options, { averageCounts: true }));
      }
      sides.push(side);
    }
  } catch (e) {
    console.error(`\nSTOPPED at ${row.match} after ${calls} calls: ${(e as Error).message}`);
    report.push({ ...row, note: 'API error, run stopped' });
    break;
  }
  const m = majorityVote(sides);
  const now2 = m ? m.side : 'NO_PICK';
  report.push({ ...row, votes: sides.map((s) => s ?? 'INVALID').join('/'), now: now2, firstRejections, invalid: sides.filter((s) => s === null).length, changed: now2 !== (r.side ?? 'NO_PICK') ? 'yes' : '' });
  if (!single) console.log(`${report.length}/${rows.length} ${row.match}: stored ${row.stored} → now ${now2} (${sides.map((s) => s ?? 'INVALID').join('/')})`);
}

if (!single || rows.length > 1) {
  console.table(report);
  const done = report.filter((x) => x.now !== undefined);
  const count = (k: string) => done.reduce((s, x) => s + Number(x[k] ?? 0), 0);
  console.log(`fixtures ${done.length}/${rows.length} · AI calls ${calls} · first-attempt rejections ${count('firstRejections')} · INVALID votes ${count('invalid')} · decisions changed ${done.filter((x) => x.changed).length}`);
} else if (report[0]?.votes) {
  console.log(`\nvotes ${JSON.stringify(report[0].votes)} · first-attempt rejections ${report[0].firstRejections} · final INVALID ${report[0].invalid} · majority → ${report[0].now}`);
}
if (values.out) writeFileSync(values.out, JSON.stringify({ report, answers }, null, 2));
await db.close();
