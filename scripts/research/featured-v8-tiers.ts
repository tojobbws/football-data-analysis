/**
 * Research, READ-ONLY ($0): what a featured-ai-v8 list (ADR 0032) would have held on the last 24 pick days, and how many of
 * its slots come from tier 1 (against the recent form), tier 2 (line outside the -1.0 to -0.5 favourite zone) and tier 3.
 *
 *   npx tsx scripts/research/featured-v8-tiers.ts [days=24]
 *
 * Candidates: DAILY hybrid SIGNAL picks, Asian handicap, any confidence, not VOID, written for the fixture's current kick-off
 * (the same filter featuredDayMatches now applies). The list is reserveFeatured(FEATURED_AI_V8), the production code, so the
 * order and the cap of 4 are not re-implemented. The result line is IN-SAMPLE volume context, not evidence: the tiers were
 * chosen after reading these same days (docs/research/featured-miss-drivers-2026-12-03.md).
 */
import { FEATURED_AI_V8, formTier, isFeaturedEligible, majorityConfidence, pointsPerGame, reserveFeatured, type FeaturedCandidate } from '@fp/analysis';
import { createPgDb } from '@fp/database';
import { loadDotEnvFile, loadEnv, pickDay } from '@fp/shared';

loadDotEnvFile();
const days = Number(process.argv[2] ?? 24);
const db = createPgDb(loadEnv().DATABASE_URL!, { max: 2 });

const { rows } = await db.query<Record<string, any>>(
  `select p.id, p.fixture_id, f.league_id, f.kickoff_at, p.market, p.selection, p.line::float8 line, p.status, p.market_probability::float8 mp,
          p.signal_strength, p.decision_rule_version engine, h.decided_at,
          coalesce(jsonb_array_length(h.input->'data_quality'->'missing'), 0) gaps,
          h.input->'home_team'->'last_5' h5, h.input->'away_team'->'last_5' a5,
          (select count(*) from jsonb_array_elements(h.votes) v where v->>'side' = h.side) agree,
          (select count(*) from jsonb_array_elements(h.votes) v where v->>'side' = h.side and v->>'confidence' = 'HIGH') vh,
          (select count(*) from jsonb_array_elements(h.votes) v where v->>'side' = h.side and v->>'confidence' in ('MEDIUM','HIGH')) vm
     from analysis_predictions p join fixtures f on f.id = p.fixture_id
     join lateral (select * from hybrid_decisions where fixture_id = p.fixture_id and publish_round = p.publish_round and engine_version = p.decision_rule_version
                     and status = 'OK' and decided_at <= p.published_at order by decided_at desc, id desc limit 1) h on true
    where p.publish_round = 'DAILY' and p.decision_rule_version = 'hybrid-ai-v1' and p.kind = 'SIGNAL' and p.market = 'ASIAN_HANDICAP'
      and p.status <> 'VOID' and abs(extract(epoch from (p.kickoff_at - f.kickoff_at))) <= 12 * 3600
      and p.published_at >= now() - ($1::int + 2) * interval '1 day'`,
  [days],
);

const conf = (s: string) => (s === 'STRONG' ? 'HIGH' : s === 'MEDIUM' ? 'MEDIUM' : 'LOW') as 'HIGH' | 'MEDIUM' | 'LOW';
type Row = FeaturedCandidate & { status: string };
const byDay = new Map<string, Row[]>();
for (const r of rows) {
  const home = r.selection === 'HOME';
  const us = pointsPerGame(home ? r.h5 : r.a5), them = pointsPerGame(home ? r.a5 : r.h5);
  const c: Row = {
    predictionId: Number(r.id), fixtureId: Number(r.fixture_id), leagueId: Number(r.league_id), kickoffAt: new Date(r.kickoff_at),
    supportScore: null, distribution: null, gateEnabled: true, market: r.market, marketProbability: r.mp, engine: r.engine,
    aiConfidence: conf(r.signal_strength), voteConfidence: majorityConfidence({ high: Number(r.vh), mediumOrHigh: Number(r.vm) }),
    dataGaps: Number(r.gaps), voteAgree: Number(r.agree), line: r.line, formGap5: us == null || them == null ? null : us - them, status: r.status,
  };
  const d = pickDay(new Date(r.decided_at)).date;
  if (!byDay.has(d)) byDay.set(d, []);
  byDay.get(d)!.push(c);
}

const last = [...byDay.keys()].sort().slice(-days);
const tot = { pool: [0, 0, 0], list: [0, 0, 0], listed: 0, empty: 0, short: 0 };
const settled = { w: 0, l: 0, push: 0, pending: 0 };
console.log('| pick day | eligible T1/T2/T3 | listed | listed T1/T2/T3 | fixtures |');
console.log('|---|---|---|---|---|');
for (const d of last) {
  const cs = byDay.get(d)!;
  const pool = cs.filter((c) => isFeaturedEligible(c, FEATURED_AI_V8));
  const list = reserveFeatured(pool, [], FEATURED_AI_V8) as Row[];
  const n = (xs: Row[]) => [1, 2, 3].map((t) => xs.filter((c) => formTier(c) === t).length);
  const p = n(pool), l = n(list);
  for (let i = 0; i < 3; i++) { tot.pool[i]! += p[i]!; tot.list[i]! += l[i]!; }
  tot.listed += list.length; if (!list.length) tot.empty++; if (list.length < 4) tot.short++;
  for (const c of list) {
    if (c.status === 'PENDING') settled.pending++;
    else if (c.status === 'PUSH') settled.push++;
    else if (c.status === 'WIN' || c.status === 'HALF_WIN') settled.w++;
    else settled.l++;
  }
  console.log(`| ${d} | ${p.join('/')} | ${list.length} | ${l.join('/')} | ${list.map((c) => c.fixtureId).join(', ')} |`);
}
const avg = (x: number) => (x / (last.length || 1)).toFixed(2);
console.log(`\n${last.length} pick days: eligible per day T1/T2/T3 = ${tot.pool.map(avg).join(' / ')}; listed per day = ${avg(tot.listed)} (T1/T2/T3 ${tot.list.map(avg).join(' / ')}); days with 4 = ${last.length - tot.short}, short (<4) = ${tot.short}, empty = ${tot.empty}`);
console.log(`listed slots: tier 1 ${tot.list[0]}, tier 2 ${tot.list[1]}, tier 3 ${tot.list[2]} of ${tot.listed}`);
console.log(`in-sample outcome of the listed slots (win incl. half / loss incl. half / push / pending): ${settled.w} / ${settled.l} / ${settled.push} / ${settled.pending} (not evidence)`);
await db.close();
