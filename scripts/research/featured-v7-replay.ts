/**
 * Research, READ-ONLY ($0): what a featured-ai-v7 list would have held on past pick days (IN-SAMPLE: the gate was
 * found on these same days, so this is a volume estimate and a sanity check, never evidence for v7).
 *
 *   npx tsx scripts/research/featured-v7-replay.ts
 *
 * v7 = ai-v6 (scope, MEDIUM-or-higher majority floor, order, 5 a day, no league cap) + one code gate on AH picks:
 *   the picked side gets goals or is level (line >= 0) AND its points per game over the last 5 minus the
 *   opponent's is at most 0.6 (both teams with last-5 data). O/U picks are not eligible.
 * The replay runs reserveFeatured with FEATURED_AI_V6 on the gated candidates, so the order is the production code.
 * Candidates: settled DAILY hybrid SIGNAL picks, prompts v1.6–v2.1.1 (kick-off time at listing is not replayed).
 */
import { clusteredMean, clusterSums, FEATURED_AI_V6, majorityConfidence, reserveFeatured, type FeaturedCandidate } from '@fp/analysis';
import { createPgDb } from '@fp/database';
import { loadDotEnvFile, loadEnv, pickDay } from '@fp/shared';

loadDotEnvFile();
const db = createPgDb(loadEnv().DATABASE_URL!, { max: 2 });
const SETTLED = ['WIN', 'HALF_WIN', 'PUSH', 'HALF_LOSS', 'LOSS'];
const VERS = ['hybrid-ai-v1.6', 'hybrid-ai-v1.7', 'hybrid-ai-v1.8', 'hybrid-ai-v1.9', 'hybrid-ai-v2.0', 'hybrid-ai-v2.1.1'];

const { rows } = await db.query<Record<string, any>>(
  `select p.id, p.fixture_id, f.league_id, f.kickoff_at, p.market, p.selection, p.line::float8 line, p.status, p.clv::float8 clv,
          p.market_probability::float8 mp, p.signal_strength, p.decision_rule_version engine, h.decided_at,
          coalesce(jsonb_array_length(h.input->'data_quality'->'missing'), 0) gaps,
          h.input->'home_team'->'last_5' h5, h.input->'away_team'->'last_5' a5,
          (select count(*) from jsonb_array_elements(h.votes) v where v->>'side' = h.side) agree,
          (select count(*) from jsonb_array_elements(h.votes) v where v->>'side' = h.side and v->>'confidence' = 'HIGH') vh,
          (select count(*) from jsonb_array_elements(h.votes) v where v->>'side' = h.side and v->>'confidence' in ('MEDIUM','HIGH')) vm,
          exists (select 1 from featured_selections fs where fs.prediction_id = p.id and fs.phase = 'CONFIRMED' and fs.version like 'featured-ai-v%') featured
     from analysis_predictions p join fixtures f on f.id = p.fixture_id
     join lateral (select * from hybrid_decisions where fixture_id = p.fixture_id and publish_round = p.publish_round and engine_version = p.decision_rule_version
                     and status = 'OK' and decided_at <= p.published_at order by decided_at desc, id desc limit 1) h on true
    where p.publish_round = 'DAILY' and p.decision_rule_version = 'hybrid-ai-v1' and p.kind = 'SIGNAL' and h.votes is not null
      and p.status = any($1::text[]) and p.prompt_version = any($2::text[])`,
  [SETTLED, VERS],
);

const pts = (t: any) => (t?.matches ? (3 * t.wins + t.draws) / t.matches : null);
const conf = (s: string) => (s === 'STRONG' ? 'HIGH' : s === 'MEDIUM' ? 'MEDIUM' : 'LOW') as 'HIGH' | 'MEDIUM' | 'LOW';
/** the v7 gate, as it would sit in packages/analysis */
export function v7Gate(c: { market: string; line: number; usPts5: number | null; themPts5: number | null }): boolean {
  if (c.market !== 'ASIAN_HANDICAP') return false;
  if (c.line < 0) return false;
  if (c.usPts5 == null || c.themPts5 == null) return false;
  return c.usPts5 - c.themPts5 <= 0.6;
}

const byDay = new Map<string, Array<FeaturedCandidate & { row: any; gate: boolean }>>();
for (const r of rows) {
  const home = r.selection === 'HOME';
  const us = pts(home ? r.h5 : r.a5), them = pts(home ? r.a5 : r.h5);
  const c = {
    predictionId: Number(r.id), fixtureId: Number(r.fixture_id), leagueId: Number(r.league_id), kickoffAt: new Date(r.kickoff_at),
    supportScore: null, distribution: null, gateEnabled: true, market: r.market, marketProbability: r.mp, engine: r.engine,
    aiConfidence: conf(r.signal_strength), voteConfidence: majorityConfidence({ high: Number(r.vh), mediumOrHigh: Number(r.vm) }),
    dataGaps: Number(r.gaps), voteAgree: Number(r.agree), row: r, gate: v7Gate({ market: r.market, line: r.line, usPts5: us, themPts5: them }),
  };
  const d = pickDay(new Date(r.decided_at)).date;
  if (!byDay.has(d)) byDay.set(d, []);
  byDay.get(d)!.push(c);
}

const v6: any[] = [], v7: any[] = [];
const perDay: number[] = [];
for (const [, cs] of [...byDay].sort()) {
  v6.push(...reserveFeatured(cs, [], FEATURED_AI_V6).map((c: any) => c.row));
  const l7 = reserveFeatured(cs.filter((c) => c.gate), [], FEATURED_AI_V6).map((c: any) => c.row);
  v7.push(...l7);
  perDay.push(l7.length);
}
const pc = (x: number | null) => (x == null ? '-' : `${(x * 100).toFixed(1)}%`);
const sg = (x: number | null) => (x == null ? '-' : (x >= 0 ? '+' : '') + (x * 100).toFixed(1));
function line(label: string, xs: any[]) {
  const s = xs.filter((r) => r.status !== 'PUSH').map((r) => ({ day: pickDay(new Date(r.decided_at)).date, y: r.status === 'WIN' || r.status === 'HALF_WIN' ? 1 : 0, w: String(r.status).startsWith('HALF') ? 0.5 : 1, mp: r.mp }));
  const hit = clusteredMean(clusterSums(s.map((r) => ({ cluster: r.day, weight: r.w, value: r.y }))));
  const ex = clusteredMean(clusterSums(s.map((r) => ({ cluster: r.day, weight: r.w, value: r.y - r.mp }))));
  const c = clusteredMean(clusterSums(xs.filter((r) => r.clv != null).map((r) => ({ cluster: pickDay(new Date(r.decided_at)).date, value: r.clv }))));
  const W = s.filter((r) => r.y).length;
  console.log(`| ${label} | ${xs.length} | ${W}-${s.length - W} | ${pc(hit.mean)} | ${sg(ex.mean)} [${sg(ex.lo)}, ${sg(ex.hi)}] | ${sg(c.mean)} [${sg(c.lo)}, ${sg(c.hi)}] |`);
}
console.log(`# featured-ai-v7 replay (IN-SAMPLE), ${byDay.size} pick days\n\n| list | picks | W-L | hit | vs market, pts | CLV, % |\n|---|---|---|---|---|---|`);
line('v6 rules replayed', v6);
line('v7 = v6 + gate', v7);
line('actually listed (ai-v4/v5)', rows.filter((r) => r.featured));
const days0 = perDay.filter((n) => n === 0).length;
console.log(`\nv7 picks per day: mean ${(v7.length / perDay.length).toFixed(1)}, days with 0: ${days0}, with 5: ${perDay.filter((n) => n === 5).length}`);
console.log(`overlap v6∩v7: ${v7.filter((r) => v6.includes(r)).length}`);
process.exit(0);
