/**
 * Dry check of the current Hybrid AI v2.1.1 code on one past fixture: rebuilds the input with collectHybridInput at the
 * stored DAILY decision time (exactly what the job would build now), asks the AI HYBRID_VOTES times with the v2.1.1
 * decider, validator and feedback retry, and prints the votes and texts beside the stored decision. Writes NOTHING.
 *
 *   npx tsx scripts/research/hybrid-v211-dry-check.ts --home "Real Sociedad" --away "Real Madrid" --date 2026-12-02 [--no-ai]
 */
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

const { values } = parseArgs({ options: { home: { type: 'string' }, away: { type: 'string' }, date: { type: 'string' }, 'no-ai': { type: 'boolean', default: false } } });
loadDotEnvFile();
const env = loadEnv();
const db = createPgDb(env.DATABASE_URL!, { max: 2 });
const repo = new Repository(db);
const ctx = { env, db, repo, log: { info: () => {}, warn: console.warn, error: console.error, debug: () => {} } } as unknown as JobContext;

const { rows } = await db.query<Record<string, any>>(
  `select f.id, f.league_id, f.kickoff_at, f.home_team_id, f.away_team_id, h.decided_at, h.side, h.status, h.prompt_version, h.summary_th, h.votes
     from fixtures f join teams th on th.id = f.home_team_id join teams ta on ta.id = f.away_team_id
     left join lateral (select * from hybrid_decisions d where d.fixture_id = f.id and d.publish_round = 'DAILY' order by decided_at desc, id desc limit 1) h on true
    where th.name = $1 and ta.name = $2 and f.kickoff_at::date between $3::date - 1 and $3::date + 1`,
  [values.home, values.away, values.date],
);
const r = rows[0];
if (!r) throw new Error('fixture not found');
const now = r.decided_at ? new Date(r.decided_at) : new Date(new Date(r.kickoff_at).getTime() - 6 * 3_600_000);
const f = { id: Number(r.id), leagueId: Number(r.league_id), kickoffAt: new Date(r.kickoff_at), homeTeamId: Number(r.home_team_id), awayTeamId: Number(r.away_team_id) };
console.log(`fixture ${f.id} kickoff ${f.kickoffAt.toISOString()} · stored DAILY decision ${r.decided_at ? new Date(r.decided_at).toISOString() : '-'} ${r.prompt_version ?? ''} ${r.status ?? ''} → ${r.side ?? '-'}`);
if (r.votes) console.log(`stored votes: ${JSON.stringify((r.votes as any[]).map((v) => v.side ?? v.status ?? null))}`);
if (r.summary_th) console.log(`stored summary_th: ${r.summary_th}`);

const { input, options, cutoffWarnings } = await collectHybridInput(ctx, f, 'DAILY', now, { inputV2: true, v20: true, version: 'v2.1.1' });
const c = input.comparison as Record<string, any>;
console.log(`\nrebuilt at ${now.toISOString()} · ${JSON.stringify(input).length} chars · cutoff warnings ${JSON.stringify(cutoffWarnings)} · api_football_prediction present: ${'api_football_prediction' in input}`);
console.log(`comparison.last_5.vs_closing_market ${JSON.stringify(c.last_5?.vs_closing_market)}`);
console.log(`comparison.last_10.vs_closing_market ${JSON.stringify(c.last_10?.vs_closing_market)}`);
console.log(`comparison.rest_days ${JSON.stringify(c.rest_days)} · matches_last_7_days ${JSON.stringify(c.matches_last_7_days)} · avg_starter_minutes_last_7_days ${JSON.stringify(c.avg_starter_minutes_last_7_days)}`);
console.log(`market.movement.since_opening ${JSON.stringify((input.market as any).movement?.since_opening)}`);
console.log(`options ${JSON.stringify(options.map((o) => [o.side, o.line, o.odds]))}`);

if (!values['no-ai']) {
  const decider = createOpenAIHybridDeciderV21({ apiKey: env.OPENAI_API_KEY!, model: hybridOpenAIModel(env)!, system: HYBRID_SYSTEM_PROMPT_V211 });
  const sides: Array<string | null> = [];
  let invalid = 0;
  for (let vote = 1; vote <= HYBRID_VOTES; vote++) {
    let previous: unknown = null;
    let feedback: string | null = null;
    let side: string | null = null;
    for (let attempt = 1; attempt <= HYBRID_MAX_ATTEMPTS; attempt++) {
      const res = feedback ? await decider.retry(input, previous, feedback) : await decider.decide(input);
      const v = validateHybridOutputV211(res.output, input, options);
      const out = res.output as Record<string, any> | null;
      console.log(`\n--- vote ${vote} attempt ${attempt}: ${v.ok ? `OK → ${v.decision!.side} ${v.decision!.confidence ?? ''}` : `REJECTED ${v.violations.join('; ')}`}`);
      if (out) {
        console.log(`summary_th: ${out.summary_th}`);
        console.log(`market_comparison_th: ${out.market_comparison_th}`);
        console.log(`supporting_evidence: ${JSON.stringify(out.supporting_evidence)}`);
      }
      if (v.ok) {
        side = v.decision!.side;
        break;
      }
      if (attempt === 1) invalid++;
      previous = res.output;
      feedback = retryFeedbackV21(locateViolations(res.output, input, options, { averageCounts: true }));
    }
    sides.push(side);
  }
  const m = majorityVote(sides);
  console.log(`\nvotes ${JSON.stringify(sides)} · first-attempt rejections ${invalid} · final INVALID ${sides.filter((s) => s === null).length} · majority ${m ? `${m.side} (${m.votes}/${HYBRID_VOTES})` : 'none → NO_PICK'}`);
}
await db.close();
