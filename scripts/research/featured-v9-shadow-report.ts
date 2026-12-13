/**
 * READ-ONLY ($0): the pre-registered review of the featured-ai-v9 shadow list against ai-v8 (ADR 0034).
 *
 *   npx tsx scripts/research/featured-v9-shadow-report.ts
 *
 * Same pick days only: a day counts when ai-v8 holds a list for it, from v9's first list on; a v9 day with no list counts
 * as a day with no v9 pick. CONFIRMED rows only. Settled = WIN / HALF_WIN / PUSH / HALF_LOSS / LOSS; half results weigh
 * 0.5 and pushes drop out of the hit rate. "vs market" = result − no-vig market probability of the pick at publish, in
 * points; units = flat 1 at the published price; CLV as stored. 95% intervals clustered by pick day.
 *
 * Criteria, fixed on 2026-12-13 before any v9 list existed (ADR 0034):
 *   review when v9 has 60 settled picks, or 28 days after its first list, whichever comes first;
 *   propose v9 for visitors only if ALL hold over the same days:
 *     (a) v9 units per pick > v8 units per pick,
 *     (b) v9 mean CLV >= v8 mean CLV,
 *     (c) v9 vs market >= 0.
 *   Otherwise v9 stays shadow or is dropped; nothing switches by itself.
 */
import { clusteredMean, clusterSums, unitsFor, type Outcome } from '@fp/analysis';
import { createPgDb } from '@fp/database';
import { loadDotEnvFile, loadEnv } from '@fp/shared';

loadDotEnvFile();
const db = createPgDb(loadEnv().DATABASE_URL!, { max: 2 });
await db.query('set session characteristics as transaction read only');
const SETTLED = ['WIN', 'HALF_WIN', 'PUSH', 'HALF_LOSS', 'LOSS'];
const MIN_PICKS = 60;
const MAX_DAYS = 28;

const first = (await db.query<{ d: string | null }>(`select min(football_date)::text d from featured_selections where version = 'featured-ai-v9'`)).rows[0]?.d ?? null;
if (!first) {
  console.log('featured-ai-v9 has no list yet: nothing to review.');
  process.exit(0);
}

const rows = (
  await db.query<Record<string, any>>(
    `select fs.version, fs.football_date::text day, fs.rank, fs.fixture_id, p.status, p.market_probability::float8 mp, p.clv::float8 clv,
            p.odds_at_publish::float8 odds, p.line::float8 line, th.name home, ta.name away
       from featured_selections fs join analysis_predictions p on p.id = fs.prediction_id
       join fixtures f on f.id = fs.fixture_id join teams th on th.id = f.home_team_id join teams ta on ta.id = f.away_team_id
      where fs.version in ('featured-ai-v8', 'featured-ai-v9') and fs.phase = 'CONFIRMED' and fs.football_date >= $1::date
        and fs.football_date in (select football_date from featured_selections where version = 'featured-ai-v8')`,
    [first],
  )
).rows;

type R = Record<string, any>;
function stat(xs: R[]) {
  const done = xs.filter((r) => SETTLED.includes(r.status));
  const s = done.filter((r) => r.status !== 'PUSH');
  const w = (r: R) => (String(r.status).startsWith('HALF') ? 0.5 : 1);
  const y = (r: R) => (r.status === 'WIN' || r.status === 'HALF_WIN' ? 1 : 0);
  const hit = clusteredMean(clusterSums(s.map((r) => ({ cluster: r.day, weight: w(r), value: y(r) }))));
  const ex = clusteredMean(clusterSums(s.map((r) => ({ cluster: r.day, weight: w(r), value: y(r) - (r.mp ?? 0.5) }))));
  const u = clusteredMean(clusterSums(done.filter((r) => r.odds != null).map((r) => ({ cluster: r.day, value: unitsFor(r.status as Outcome, r.odds) }))));
  const clv = clusteredMean(clusterSums(done.filter((r) => r.clv != null).map((r) => ({ cluster: r.day, value: r.clv }))));
  return { listed: xs.length, settled: done.length, W: s.filter((r) => y(r) === 1).length, L: s.filter((r) => y(r) === 0).length, hit, ex, u, clv };
}
const pc = (x: number | null) => (x == null ? '-' : `${(x * 100).toFixed(1)}%`);
const pt = (x: number | null) => (x == null ? '-' : `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}`);
const un = (x: number | null) => (x == null ? '-' : `${x >= 0 ? '+' : ''}${x.toFixed(3)}`);

const v8 = rows.filter((r) => r.version === 'featured-ai-v8');
const v9 = rows.filter((r) => r.version === 'featured-ai-v9');
const s8 = stat(v8), s9 = stat(v9);
console.log(`# featured-ai-v9 shadow against ai-v8 (ADR 0034)\n\nfirst v9 day ${first}, same pick days ${new Set(v8.map((r) => r.day)).size}\n`);
console.log('| list | listed | settled | W-L | hit | vs market, pts [95% CI] | units/pick [95% CI] | CLV [95% CI] |\n|---|---|---|---|---|---|---|---|');
for (const [l, s] of [['ai-v8 (visible)', s8], ['ai-v9 (shadow)', s9]] as const)
  console.log(`| ${l} | ${s.listed} | ${s.settled} | ${s.W}-${s.L} | ${pc(s.hit.mean)} | ${pt(s.ex.mean)} [${pt(s.ex.lo)}, ${pt(s.ex.hi)}] | ${un(s.u.mean)} [${un(s.u.lo)}, ${un(s.u.hi)}] | ${pt(s.clv.mean)}% [${pt(s.clv.lo)}, ${pt(s.clv.hi)}] |`);
const both = v9.filter((r) => v8.some((x) => x.day === r.day && x.fixture_id === r.fixture_id)).length;
console.log(`\nv9 picks also on the v8 list: ${both} of ${v9.length}`);

const elapsed = Math.floor((Date.now() - Date.parse(`${first}T07:00:00Z`)) / 86_400_000);
const due = s9.settled >= MIN_PICKS || elapsed >= MAX_DAYS;
const a = s9.u.mean != null && s8.u.mean != null && s9.u.mean > s8.u.mean;
const b = s9.clv.mean != null && s8.clv.mean != null && s9.clv.mean >= s8.clv.mean;
const c = s9.ex.mean != null && s9.ex.mean >= 0;
console.log(`\n## Pre-registered review\n`);
console.log(`- due: ${due ? 'YES' : 'not yet'} (v9 settled ${s9.settled} of ${MIN_PICKS}; day ${elapsed} of ${MAX_DAYS})`);
console.log(`- (a) v9 units/pick > v8: ${un(s9.u.mean)} vs ${un(s8.u.mean)} → ${a ? 'met' : 'not met'}`);
console.log(`- (b) v9 CLV >= v8 CLV: ${pt(s9.clv.mean)}% vs ${pt(s8.clv.mean)}% → ${b ? 'met' : 'not met'}`);
console.log(`- (c) v9 vs market >= 0: ${pt(s9.ex.mean)} → ${c ? 'met' : 'not met'}`);
console.log(`- verdict: ${!due ? 'WAIT (numbers above are interim, do not act on them)' : a && b && c ? 'PROPOSE v9 to the owner (a decision, not an automatic switch)' : 'KEEP v8; v9 stays shadow or is dropped'}`);
console.log(`\nNote: at 60 picks a 95% interval on units per pick is about ±0.25 wide, so only a large gap can show.`);
await db.close();
