/**
 * Research, READ-ONLY ($0: no AI call, no API call, no write). Owner 2026-12-12, step 1 before a shadow code gate on
 * favourite handicap lines (pick-miss-study-2026-12-12: favourites giving -0.75 / -1.0 with 3/3 votes lost 32% vs 51%).
 *
 *   npx tsx scripts/research/fav-line-gate-check.ts
 *
 * Population: settled DAILY Hybrid AI (hybrid-ai-v1 engine) SIGNAL picks. Fair hit = win weight / weight (half = 0.5,
 * push out); market = mean no-vig market probability over the same weights; units at odds_at_publish; CLV as stored;
 * 95% intervals clustered by pick day (14:00 Thai). Periods: all Hybrid DAILY; v2.1.1 first half (pick days 17-29 Nov)
 * and second half (30 Nov on, the H1-H3 pre-registration cut).
 *
 * 1. Favourite line buckets x vote agreement (3/3 vs 2/3).
 * 2. Gate impact: (A) line in {-0.75, -1.0} AND 3/3 shadowed; (B) every line in {-0.75, -1.0} shadowed.
 * 3. v2.1.1 pick days: featured-ai-v8 vs featured-ai-v7 vs a combined 4-a-day rule, all replayed with the production
 *    reserveFeatured where one exists (v7 / v8), the combined rule written here. IN-SAMPLE: the rule's thresholds were
 *    read off these days, so its line is volume and a sanity check, not evidence.
 */
import { clusteredMean, clusterSums, FEATURED_AI_V7, FEATURED_AI_V8, isFeaturedEligible, majorityConfidence, pointsPerGame, reserveFeatured, unitsFor, type FeaturedCandidate, type Outcome } from '@fp/analysis';
import { createPgDb } from '@fp/database';
import { loadDotEnvFile, loadEnv, pickDay } from '@fp/shared';

loadDotEnvFile();
const db = createPgDb(loadEnv().DATABASE_URL!, { max: 2 });
const SETTLED = ['WIN', 'HALF_WIN', 'PUSH', 'HALF_LOSS', 'LOSS'];
const BIG5 = [39, 140, 78, 135, 61];
const HALF = '2026-11-30';

const { rows } = await db.query<Record<string, any>>(
  `select p.id, p.fixture_id, f.league_id, f.kickoff_at, p.market, p.selection, p.line::float8 line, p.status, p.odds_at_publish::float8 odds,
          p.clv::float8 clv, p.market_probability::float8 mp, p.signal_strength, p.prompt_version pv, p.decision_rule_version engine, h.decided_at,
          coalesce(jsonb_array_length(h.input->'data_quality'->'missing'), 0) gaps,
          h.input->'home_team'->'last_5' h5, h.input->'away_team'->'last_5' a5,
          (h.input->'market'->'movement'->'opening'->>'handicap_home_probability_no_vig')::float8 open_hp,
          (h.input->'market'->'movement'->'now'->>'handicap_home_probability_no_vig')::float8 now_hp,
          (h.input->'market'->'movement'->'opening'->>'handicap_home_line')::float8 open_hl,
          (h.input->'market'->'movement'->'now'->>'handicap_home_line')::float8 now_hl,
          case when h.votes is null then null else (select count(*) from jsonb_array_elements(h.votes) v where v->>'side' = h.side) end agree,
          (select count(*) from jsonb_array_elements(coalesce(h.votes, '[]'::jsonb)) v where v->>'side' = h.side and v->>'confidence' = 'HIGH') vh,
          (select count(*) from jsonb_array_elements(coalesce(h.votes, '[]'::jsonb)) v where v->>'side' = h.side and v->>'confidence' in ('MEDIUM','HIGH')) vm
     from analysis_predictions p join fixtures f on f.id = p.fixture_id
     join lateral (select * from hybrid_decisions where fixture_id = p.fixture_id and publish_round = p.publish_round and engine_version = p.decision_rule_version
                     and status = 'OK' and decided_at <= p.published_at order by decided_at desc, id desc limit 1) h on true
    where p.publish_round = 'DAILY' and p.decision_rule_version = 'hybrid-ai-v1' and p.kind = 'SIGNAL' and p.status <> 'VOID'
      and abs(extract(epoch from (p.kickoff_at - f.kickoff_at))) <= 12 * 3600`,
);

type R = Record<string, any>;
const picks: R[] = rows.map((r) => {
  const home = r.selection === 'HOME';
  const us = pointsPerGame(home ? r.h5 : r.a5), them = pointsPerGame(home ? r.a5 : r.h5);
  const move = r.market === 'ASIAN_HANDICAP' && r.open_hp != null && r.now_hp != null && r.open_hl === r.now_hl ? (home ? 1 : -1) * (r.now_hp - r.open_hp) : null;
  return { ...r, day: pickDay(new Date(r.decided_at)).date, agree: r.agree == null ? null : Number(r.agree), formGap5: us == null || them == null ? null : us - them, move, settled: SETTLED.includes(r.status) };
});
const settled = picks.filter((p) => p.settled);
const ah = settled.filter((p) => p.market === 'ASIAN_HANDICAP');
const is = (x: number, v: number) => Math.abs(x - v) < 1e-9;
const shadowA = (p: R) => p.market === 'ASIAN_HANDICAP' && (is(p.line, -0.75) || is(p.line, -1)) && p.agree === 3;
const shadowB = (p: R) => p.market === 'ASIAN_HANDICAP' && (is(p.line, -0.75) || is(p.line, -1));

const pc = (x: number | null) => (x == null ? '-' : (x * 100).toFixed(1));
const sg = (x: number | null, d = 3) => (x == null ? '-' : (x >= 0 ? '+' : '') + x.toFixed(d));
function stats(xs: R[]) {
  let pts = 0, w = 0, mp = 0, W = 0, L = 0, P = 0;
  for (const r of xs) {
    if (r.status === 'PUSH') { P++; continue; }
    const wt = r.status === 'HALF_WIN' || r.status === 'HALF_LOSS' ? 0.5 : 1;
    w += wt; mp += (r.mp ?? 0.5) * wt;
    if (r.status === 'WIN' || r.status === 'HALF_WIN') { pts += wt; W++; } else L++;
  }
  const u = clusteredMean(clusterSums(xs.filter((r) => r.odds != null).map((r) => ({ cluster: r.day, value: unitsFor(r.status as Outcome, r.odds) }))));
  const c = clusteredMean(clusterSums(xs.filter((r) => r.clv != null).map((r) => ({ cluster: r.day, value: r.clv }))));
  return { n: xs.length, W, L, P, hit: w ? pts / w : null, mkt: w ? mp / w : null, u, c };
}
const HEAD = '| group | n | W-L-P | fair hit % | market % | vs market (pts) | units/pick [95% CI] | mean CLV [95% CI] |\n|---|---|---|---|---|---|---|---|';
function row(label: string, xs: R[]) {
  const s = stats(xs);
  const vs = s.hit == null || s.mkt == null ? null : (s.hit - s.mkt) * 100;
  console.log(`| ${label} | ${s.n} | ${s.W}-${s.L}-${s.P} | ${pc(s.hit)} | ${pc(s.mkt)} | ${sg(vs, 1)} | ${sg(s.u.mean)} [${sg(s.u.lo)}, ${sg(s.u.hi)}] | ${s.c.mean == null ? '-' : (s.c.mean * 100).toFixed(2) + '%'} [${s.c.lo == null ? '-' : (s.c.lo * 100).toFixed(2)}, ${s.c.hi == null ? '-' : (s.c.hi * 100).toFixed(2)}] |`);
}

const PERIODS: Array<[string, (p: R) => boolean]> = [
  ['All Hybrid DAILY', () => true],
  ['v2.1.1 all', (p) => p.pv === 'hybrid-ai-v2.1.1'],
  ['v2.1.1 first half (17-29 Nov)', (p) => p.pv === 'hybrid-ai-v2.1.1' && p.day < HALF],
  ['v2.1.1 second half (30 Nov on)', (p) => p.pv === 'hybrid-ai-v2.1.1' && p.day >= HALF],
];
const BUCKETS: Array<[string, (p: R) => boolean]> = [
  ['-0.5', (p) => is(p.line, -0.5)], ['-0.75', (p) => is(p.line, -0.75)], ['-1.0', (p) => is(p.line, -1)], ['<= -1.25', (p) => p.line <= -1.25 + 1e-9],
];

// ------------------------------------------------------------------ 1
console.log('# Favourite-line gate check (read-only)\n');
const dd = settled.map((p) => p.day).sort();
console.log(`Settled DAILY Hybrid picks: ${settled.length} (AH ${ah.length}), pick days ${dd[0]} .. ${dd.at(-1)}. Votes exist from prompt v1.6 on; earlier picks show as "no votes".\n`);
console.log('## 1. Favourite line buckets × vote agreement (AH)');
for (const [pn, pf] of PERIODS) {
  console.log(`\n### ${pn}\n\n${HEAD}`);
  for (const [bn, bf] of BUCKETS) {
    const b = ah.filter((p) => pf(p) && bf(p));
    row(`${bn} all`, b);
    row(`${bn} 3/3`, b.filter((p) => p.agree === 3));
    row(`${bn} 2/3`, b.filter((p) => p.agree === 2));
    if (b.some((p) => p.agree == null)) row(`${bn} no votes`, b.filter((p) => p.agree == null));
  }
  row('**-0.75 / -1.0 together, 3/3**', ah.filter((p) => pf(p) && shadowA(p)));
  row('**-0.75 / -1.0 together, 2/3**', ah.filter((p) => pf(p) && shadowB(p) && p.agree === 2));
}

// ------------------------------------------------------------------ 2
console.log('\n## 2. Gate impact on the published DAILY picks (all markets)');
for (const [pn, pf] of PERIODS) {
  const all = settled.filter(pf);
  const a = all.filter(shadowA), b = all.filter(shadowB);
  console.log(`\n### ${pn}\n\nshadowed: (A) ${a.length} of ${all.length} = ${pc(a.length / Math.max(1, all.length))}% · (B) ${b.length} of ${all.length} = ${pc(b.length / Math.max(1, all.length))}%\n\n${HEAD}`);
  row('published now', all);
  row('(A) after gate: published', all.filter((p) => !shadowA(p)));
  row('(A) the shadowed picks', a);
  row('(B) after gate: published', all.filter((p) => !shadowB(p)));
  row('(B) the shadowed picks', b);
  row('B minus A: -0.75/-1.0 with 2/3 or no votes', b.filter((p) => !shadowA(p)));
}

// ------------------------------------------------------------------ 3
console.log('\n## 3. v2.1.1 pick days: featured-ai-v8 vs featured-ai-v7 vs combined rule (replays, IN-SAMPLE)');
const conf = (s: string) => (s === 'STRONG' ? 'HIGH' : s === 'MEDIUM' ? 'MEDIUM' : 'LOW') as 'HIGH' | 'MEDIUM' | 'LOW';
type C = FeaturedCandidate & { row: R };
const cand = (r: R): C => ({
  predictionId: Number(r.id), fixtureId: Number(r.fixture_id), leagueId: Number(r.league_id), kickoffAt: new Date(r.kickoff_at),
  supportScore: null, distribution: null, gateEnabled: true, market: r.market, marketProbability: r.mp, engine: r.engine,
  aiConfidence: conf(r.signal_strength), voteConfidence: r.agree == null ? null : majorityConfidence({ high: Number(r.vh), mediumOrHigh: Number(r.vm) }),
  dataGaps: Number(r.gaps), voteAgree: r.agree, line: r.line, formGap5: r.formGap5, row: r,
});
function combinedTier(c: C): 1 | 2 | 3 {
  const l = c.line ?? 0, moved = c.row.move != null && c.row.move > 0.02;
  if (l >= 0 && c.formGap5 != null && c.formGap5 <= 0.6 && !moved) return 1;
  if (l >= 0 || (l >= -0.5 && l <= -0.25)) return 2;
  return 3;
}
function combined(pool: C[]): C[] {
  return pool
    .filter((c) => isFeaturedEligible(c, FEATURED_AI_V8))
    .sort((a, b) => combinedTier(a) - combinedTier(b) || (BIG5.includes(a.leagueId) ? 0 : 1) - (BIG5.includes(b.leagueId) ? 0 : 1) || (a.dataGaps ?? 0) - (b.dataGaps ?? 0) || a.kickoffAt.getTime() - b.kickoffAt.getTime() || a.fixtureId - b.fixtureId)
    .slice(0, 4);
}
const v211Days = [...new Set(picks.filter((p) => p.pv === 'hybrid-ai-v2.1.1').map((p) => p.day))].sort();
const doneDays = v211Days.filter((d) => picks.filter((p) => p.day === d && p.market === 'ASIAN_HANDICAP').every((p) => p.settled));
const lists: Record<string, R[]> = { v8: [], v7: [], combined: [] };
const tierCount = [0, 0, 0];
for (const d of doneDays) {
  const pool = picks.filter((p) => p.day === d && p.market === 'ASIAN_HANDICAP' && p.pv === 'hybrid-ai-v2.1.1').map(cand);
  lists.v8!.push(...(reserveFeatured(pool, [], FEATURED_AI_V8) as C[]).map((c) => ({ ...c.row, tier: 0 })));
  lists.v7!.push(...(reserveFeatured(pool, [], FEATURED_AI_V7) as C[]).map((c) => c.row));
  const cl = combined(pool);
  for (const c of cl) tierCount[combinedTier(c) - 1]!++;
  lists.combined!.push(...cl.map((c) => c.row));
}
const pool211 = ah.filter((p) => p.pv === 'hybrid-ai-v2.1.1' && doneDays.includes(p.day));
console.log(`\nPick days ${doneDays[0]} .. ${doneDays.at(-1)} (${doneDays.length} days, every AH pick settled). Combined rule slots by tier: T1 ${tierCount[0]}, T2 ${tierCount[1]}, T3 ${tierCount[2]}.\n`);
for (const [nm, f] of [['whole period', () => true], ['first half (17-29 Nov)', (p: R) => p.day < HALF], ['second half (30 Nov on)', (p: R) => p.day >= HALF]] as const) {
  console.log(`\n### ${nm}\n\n${HEAD}`);
  row('all v2.1.1 AH picks (the pool)', pool211.filter(f));
  row('featured-ai-v8 replay', lists.v8!.filter((p) => p.settled && f(p)));
  row('featured-ai-v7 replay', lists.v7!.filter((p) => p.settled && f(p)));
  row('combined rule replay', lists.combined!.filter((p) => p.settled && f(p)));
  row('combined rule, -0.75/-1.0 slots (tier 3)', lists.combined!.filter((p) => p.settled && f(p) && shadowB(p)));
}
const per = (xs: R[]) => (xs.length / doneDays.length).toFixed(2);
console.log(`\nslots per day: v8 ${per(lists.v8!)}, v7 ${per(lists.v7!)}, combined ${per(lists.combined!)}; -0.75/-1.0 slots: v8 ${lists.v8!.filter(shadowB).length}, v7 ${lists.v7!.filter(shadowB).length}, combined ${lists.combined!.filter(shadowB).length}`);

// stored lists, for reference (what visitors saw / the v7 shadow), from their first day
const stored = (await db.query<Record<string, any>>(`select version, prediction_id from featured_selections where phase = 'CONFIRMED' and version in ('featured-ai-v8','featured-ai-v7')`)).rows;
const byId = new Map(settled.map((p) => [Number(p.id), p]));
console.log(`\n### Stored lists (not replays), settled picks\n\n${HEAD}`);
for (const v of ['featured-ai-v8', 'featured-ai-v7']) row(`${v} stored`, stored.filter((s) => s.version === v).map((s) => byId.get(Number(s.prediction_id))).filter((p): p is R => !!p));
await db.close();
process.exit(0);
