/**
 * READ-ONLY ($0): the pre-registered review of the featured-ai-v7 shadow list against ai-v6 (ADR 0031).
 *
 *   npx tsx scripts/research/featured-v7-shadow-report.ts
 *
 * Same pick days only: a day counts when ai-v6 holds a list for it and the v7 job had its chance that day (v7's first
 * row onward); a v7 day with no list counts as a day with no v7 pick. CONFIRMED rows only. Settled = WIN / HALF_WIN /
 * PUSH / HALF_LOSS / LOSS; half results weigh 0.5, pushes drop out. "vs market" = result − no-vig market probability
 * of the pick at publish, in points; CLV as stored. 95% intervals clustered by pick day.
 *
 * Criteria, fixed on 2026-12-03 before any v7 list existed (ADR 0031):
 *   review when v7 has 60 settled picks, or 28 days after its first list, whichever comes first;
 *   propose v7 for visitors only if ALL hold:
 *     (a) v7 vs market − v6 vs market >= +5 pts over the same days,
 *     (b) v7 mean CLV >= 0,
 *     (c) H2 (ADR 0020/0021 review, picks from 30 Nov 2026) is not contradicted: the AH underdog/level fair hit is not
 *         below the favourite's.
 *   Otherwise v7 stays shadow or is dropped; nothing switches by itself.
 */
import { clusteredMean, clusterSums } from '@fp/analysis';
import { createPgDb } from '@fp/database';
import { loadDotEnvFile, loadEnv } from '@fp/shared';

loadDotEnvFile();
const db = createPgDb(loadEnv().DATABASE_URL!, { max: 2 });
const SETTLED = ['WIN', 'HALF_WIN', 'PUSH', 'HALF_LOSS', 'LOSS'];
const MIN_PICKS = 60;
const MAX_DAYS = 28;
const MIN_LEAD = 0.05;
const H2_FROM = '2026-11-30T07:00:00Z'; // the 30 Nov 2026 14:00 Thai pick run
/**
 * The first pick day counted. v7 went live at about 16:00 Thai on 3 Dec 2026, after ai-v6 had chosen that day's list,
 * so its 3 Dec list (if any) saw fewer matches and is left out.
 */
const REVIEW_FROM = '2026-12-04';

const first = (await db.query<{ d: string | null }>(`select min(football_date)::text d from featured_selections where version = 'featured-ai-v7' and football_date >= $1::date`, [REVIEW_FROM])).rows[0]?.d ?? null;
if (!first) {
  console.log('featured-ai-v7 has no list yet: nothing to review.');
  process.exit(0);
}

const rows = (
  await db.query<Record<string, any>>(
    `select fs.version, fs.football_date::text day, fs.rank, p.status, p.market_probability::float8 mp, p.clv::float8 clv,
            p.line::float8 line, th.name home, ta.name away, p.selection
       from featured_selections fs join analysis_predictions p on p.id = fs.prediction_id
       join fixtures f on f.id = fs.fixture_id join teams th on th.id = f.home_team_id join teams ta on ta.id = f.away_team_id
      where fs.version in ('featured-ai-v6', 'featured-ai-v7') and fs.phase = 'CONFIRMED' and fs.football_date >= $1::date
        and fs.football_date in (select football_date from featured_selections where version = 'featured-ai-v6')`,
    [first],
  )
).rows;

type R = Record<string, any>;
function stat(xs: R[]) {
  const s = xs.filter((r) => SETTLED.includes(r.status) && r.status !== 'PUSH');
  const w = (r: R) => (String(r.status).startsWith('HALF') ? 0.5 : 1);
  const y = (r: R) => (r.status === 'WIN' || r.status === 'HALF_WIN' ? 1 : 0);
  const hit = clusteredMean(clusterSums(s.map((r) => ({ cluster: r.day, weight: w(r), value: y(r) }))));
  const ex = clusteredMean(clusterSums(s.map((r) => ({ cluster: r.day, weight: w(r), value: y(r) - (r.mp ?? 0.5) }))));
  const clv = clusteredMean(clusterSums(xs.filter((r) => SETTLED.includes(r.status) && r.clv != null).map((r) => ({ cluster: r.day, value: r.clv }))));
  const settled = xs.filter((r) => SETTLED.includes(r.status)).length;
  return { listed: xs.length, settled, W: s.filter((r) => y(r) === 1).length, L: s.filter((r) => y(r) === 0).length, hit, ex, clv };
}
const pc = (x: number | null) => (x == null ? '-' : `${(x * 100).toFixed(1)}%`);
const pt = (x: number | null) => (x == null ? '-' : `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}`);

const v6 = rows.filter((r) => r.version === 'featured-ai-v6');
const v7 = rows.filter((r) => r.version === 'featured-ai-v7');
const days = new Set(v6.map((r) => r.day)).size;
const s6 = stat(v6);
const s7 = stat(v7);

console.log(`# featured-ai-v7 shadow against ai-v6 (ADR 0031)\n\nfirst v7 day ${first}, same pick days ${days}\n`);
console.log('| list | listed | settled | W-L | fair hit | vs market, pts [95% CI] | CLV [95% CI] |\n|---|---|---|---|---|---|---|');
for (const [l, s] of [['ai-v6 (visible)', s6], ['ai-v7 (shadow)', s7]] as const)
  console.log(`| ${l} | ${s.listed} | ${s.settled} | ${s.W}-${s.L} | ${pc(s.hit.mean)} | ${pt(s.ex.mean)} [${pt(s.ex.lo)}, ${pt(s.ex.hi)}] | ${pt(s.clv.mean)}% [${pt(s.clv.lo)}, ${pt(s.clv.hi)}] |`);
const both = v7.filter((r) => v6.some((x) => x.day === r.day && x.home === r.home && x.away === r.away)).length;
console.log(`\nv7 picks also on the v6 list: ${both} of ${v7.length}`);

// H2: AH underdog/level against favourite, every DAILY Hybrid AI pick from 30 Nov 2026
const h2 = (
  await db.query<Record<string, any>>(
    `select p.status, p.line::float8 line, p.market_probability::float8 mp, to_char(p.published_at at time zone 'Asia/Bangkok' - interval '14 hours', 'YYYY-MM-DD') day
       from analysis_predictions p
      where p.publish_round = 'DAILY' and p.decision_rule_version = 'hybrid-ai-v1' and p.kind = 'SIGNAL' and p.market = 'ASIAN_HANDICAP'
        and p.published_at >= $1 and p.status = any($2::text[])`,
    [H2_FROM, SETTLED],
  )
).rows;
const dog = stat(h2.filter((r) => r.line >= 0));
const fav = stat(h2.filter((r) => r.line < 0));
console.log(`\nH2 (picks from 30 Nov): underdog/level ${dog.W}-${dog.L} ${pc(dog.hit.mean)}, favourite ${fav.W}-${fav.L} ${pc(fav.hit.mean)} (H2 itself is judged at 100 picks each)`);

// the pre-registered decision
const elapsed = Math.floor((Date.now() - Date.parse(`${first}T07:00:00Z`)) / 86_400_000);
const due = s7.settled >= MIN_PICKS || elapsed >= MAX_DAYS;
const lead = s7.ex.mean != null && s6.ex.mean != null ? s7.ex.mean - s6.ex.mean : null;
const a = lead != null && lead >= MIN_LEAD;
const b = s7.clv.mean != null && s7.clv.mean >= 0;
const c = dog.hit.mean != null && fav.hit.mean != null && dog.hit.mean >= fav.hit.mean;
console.log(`\n## Pre-registered review\n`);
console.log(`- due: ${due ? 'YES' : 'not yet'} (v7 settled ${s7.settled} of ${MIN_PICKS}; day ${elapsed} of ${MAX_DAYS})`);
console.log(`- (a) v7 − v6 vs market >= +5 pts: ${pt(lead)} → ${a ? 'met' : 'not met'}`);
console.log(`- (b) v7 CLV >= 0: ${pt(s7.clv.mean)}% → ${b ? 'met' : 'not met'}`);
console.log(`- (c) H2 not contradicted (underdog/level hit >= favourite hit): ${c ? 'met' : 'not met'}`);
console.log(`- verdict: ${!due ? 'WAIT (numbers above are interim, do not act on them)' : a && b && c ? 'PROPOSE v7 to the owner (a decision, not an automatic switch)' : 'KEEP v6; v7 stays shadow or is dropped'}`);
console.log(`\nNote: at 60 picks a 95% interval on "vs market" is about ±12 pts wide, so only a large lead can show.`);
await db.close();
