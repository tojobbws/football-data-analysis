/**
 * Research, READ-ONLY ($0): sanity check before drafting featured-ai-v7 (owner 2026-12-03).
 *
 *   npx tsx scripts/research/featured-v7-sanity.ts
 *
 * 1. Underdog regime: did the underdog/level side of the main AH line simply beat its price in this window,
 *    whatever the AI picked? Two populations:
 *    (a) the 474 fixtures the AI picked on AH (same as featured-miss-drivers.ts), the underdog side of the
 *        published line, settled by flipping the pick when the AI took the favourite;
 *    (b) every fixture with an OK DAILY hybrid decision v1.6–v2.1.1 (NO_PICK and O/U included), the underdog side
 *        of the AH main line in the decision input at 14:00, settled from the 90-minute score.
 *    Underdog = the side getting goals; on a level (0) line, the side with the lower no-vig probability.
 * 2. CLV of "underdog/level & not ahead on form" against "favourite & ahead on form" (points/game last 5,
 *    us − them, threshold 0.6), clustered by pick day.
 */
import { clusteredMean, clusterSums, settle, type Outcome } from '@fp/analysis';
import { createPgDb } from '@fp/database';
import { loadDotEnvFile, loadEnv, pickDay } from '@fp/shared';

loadDotEnvFile();
const db = createPgDb(loadEnv().DATABASE_URL!, { max: 2 });
const SETTLED = ['WIN', 'HALF_WIN', 'PUSH', 'HALF_LOSS', 'LOSS'];
const VERS = ['hybrid-ai-v1.6', 'hybrid-ai-v1.7', 'hybrid-ai-v1.8', 'hybrid-ai-v1.9', 'hybrid-ai-v2.0', 'hybrid-ai-v2.1.1'];
const OOS = Date.parse('2026-11-23T07:00:00Z');
const FLIP: Record<string, Outcome> = { WIN: 'LOSS', HALF_WIN: 'HALF_LOSS', PUSH: 'PUSH', HALF_LOSS: 'HALF_WIN', LOSS: 'WIN' };

type R = { day: string; oos: boolean; status: Outcome; mp: number; clv?: number | null };
const pc = (x: number | null) => (x == null ? '-' : `${(x * 100).toFixed(1)}%`);
const sg = (x: number | null, d = 1) => (x == null ? '-' : (x >= 0 ? '+' : '') + (x * 100).toFixed(d));
function row(label: string, xs: R[]) {
  const s = xs.filter((r) => r.status !== 'PUSH').map((r) => ({ ...r, y: r.status === 'WIN' || r.status === 'HALF_WIN' ? 1 : 0, w: r.status.startsWith('HALF') ? 0.5 : 1 }));
  const hit = clusteredMean(clusterSums(s.map((r) => ({ cluster: r.day, weight: r.w, value: r.y }))));
  const mkt = clusteredMean(clusterSums(s.map((r) => ({ cluster: r.day, weight: r.w, value: r.mp }))));
  const ex = clusteredMean(clusterSums(s.map((r) => ({ cluster: r.day, weight: r.w, value: r.y - r.mp }))));
  const W = s.filter((r) => r.y === 1).length, L = s.length - W;
  console.log(`| ${label} | ${xs.length} | ${W}-${L} | ${pc(hit.mean)} | ${pc(mkt.mean)} | ${sg(ex.mean)} [${sg(ex.lo)}, ${sg(ex.hi)}] |`);
}
const head = (t: string) => console.log(`\n### ${t}\n\n| group | n | W-L | hit | market | vs market, pts [95% CI] |\n|---|---|---|---|---|---|`);

// ---------- (a) picked AH fixtures
const picks = (
  await db.query<Record<string, any>>(
    `select p.selection, p.line::float8 line, p.status, p.clv::float8 clv, p.market_probability::float8 mp, h.decided_at, h.input
       from analysis_predictions p
       join lateral (select * from hybrid_decisions where fixture_id = p.fixture_id and publish_round = p.publish_round and engine_version = p.decision_rule_version
                       and status = 'OK' and decided_at <= p.published_at order by decided_at desc, id desc limit 1) h on true
      where p.publish_round = 'DAILY' and p.decision_rule_version = 'hybrid-ai-v1' and p.kind = 'SIGNAL' and p.market = 'ASIAN_HANDICAP'
        and p.status = any($1::text[]) and p.prompt_version = any($2::text[])`,
    [SETTLED, VERS],
  )
).rows;
const pts5 = (t: any) => (t?.last_5?.matches ? (3 * t.last_5.wins + t.last_5.draws) / t.last_5.matches : null);
const a: R[] = [];
const groups = { dogNotAhead: [] as R[], favAhead: [] as R[], favNotAhead: [] as R[], dogAhead: [] as R[] };
for (const p of picks) {
  const day = pickDay(new Date(p.decided_at)).date, oos = Date.parse(p.decided_at) >= OOS;
  const pickIsDog = p.line > 0 || (p.line === 0 && p.mp < 0.5);
  a.push({ day, oos, status: pickIsDog ? p.status : FLIP[p.status]!, mp: pickIsDog ? p.mp : 1 - p.mp });
  const home = p.selection === 'HOME';
  const g1 = pts5(home ? p.input?.home_team : p.input?.away_team), g2 = pts5(home ? p.input?.away_team : p.input?.home_team);
  if (g1 == null || g2 == null) continue;
  const ahead = g1 - g2 > 0.6;
  const r: R = { day, oos, status: p.status, mp: p.mp, clv: p.clv };
  if (p.line >= 0) (ahead ? groups.dogAhead : groups.dogNotAhead).push(r);
  else (ahead ? groups.favAhead : groups.favNotAhead).push(r);
}
console.log('# featured-ai-v7 sanity check');
head('1a. Underdog/level side of the 474 picked AH fixtures (whoever the AI picked)');
row('all', a);
row('before 23 Nov', a.filter((r) => !r.oos));
row('from 23 Nov', a.filter((r) => r.oos));

// ---------- (b) every DAILY decision fixture
const dec = (
  await db.query<Record<string, any>>(
    `select distinct on (h.fixture_id) h.fixture_id, h.decided_at, h.side, h.input, coalesce(f.ft_home, f.goals_home) gh, coalesce(f.ft_away, f.goals_away) ga
       from hybrid_decisions h join fixtures f on f.id = h.fixture_id
      where h.publish_round = 'DAILY' and h.status = 'OK' and h.prompt_version = any($1::text[])
        and f.status_short in ('FT','AET','PEN') and coalesce(f.ft_home, f.goals_home) is not null
      order by h.fixture_id, h.decided_at desc, h.id desc`,
    [VERS],
  )
).rows;
const b: R[] = [];
const bBySide: Record<string, R[]> = {};
for (const d of dec) {
  const ah = d.input?.market?.asian_handicap;
  const hl = Number(ah?.home_line);
  const hp = Number(d.input?.market?.movement?.now?.handicap_home_probability_no_vig ?? ah?.options?.find((o: any) => o.line === hl && o.option)?.market_probability_no_vig);
  if (ah?.status !== 'OK' || !Number.isFinite(hl) || !Number.isFinite(hp)) continue;
  const homeIsDog = hl > 0 || (hl === 0 && hp < 0.5);
  const st = settle({ market: 'ASIAN_HANDICAP', selection: homeIsDog ? 'HOME' : 'AWAY', line: homeIsDog ? hl : -hl }, d.gh, d.ga);
  const r: R = { day: pickDay(new Date(d.decided_at)).date, oos: Date.parse(d.decided_at) >= OOS, status: st, mp: homeIsDog ? hp : 1 - hp };
  b.push(r);
  (bBySide[d.side] ??= []).push(r);
  const gd = pts5(homeIsDog ? d.input?.home_team : d.input?.away_team), go = pts5(homeIsDog ? d.input?.away_team : d.input?.home_team);
  if (gd != null && go != null) (bBySide[gd - go > 0.6 ? 'blind: underdog ahead on form' : 'blind: underdog NOT ahead on form'] ??= []).push(r);
  if (gd != null && go != null && gd - go <= 0.6) (bBySide[`blind NOT ahead, ${r.oos ? 'from' : 'before'} 23 Nov`] ??= []).push(r);
  if (gd != null && go != null && gd - go <= 0.6 && d.side !== 'UNDERDOG') (bBySide['blind NOT ahead, AI did not pick the underdog'] ??= []).push(r);
}
head('1b. Underdog/level side of the AH main line, every DAILY decision fixture (incl. NO_PICK, O/U)');
row('all', b);
row('before 23 Nov', b.filter((r) => !r.oos));
row('from 23 Nov', b.filter((r) => r.oos));
for (const [s, xs] of Object.entries(bBySide)) row(`AI decision ${s}`, xs);

// ---------- 2. CLV by group
console.log('\n### 2. CLV by group (AH picks, points gap last 5 threshold 0.6)\n\n| group | n | CLV [95% CI] | before 23 Nov | from 23 Nov |\n|---|---|---|---|---|');
const clv = (xs: R[]) => clusteredMean(clusterSums(xs.filter((r) => r.clv != null).map((r) => ({ cluster: r.day, value: r.clv! }))));
const f4 = (x: number | null) => (x == null ? '-' : `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2)}%`);
for (const [l, xs] of [['underdog/level & not ahead', groups.dogNotAhead], ['underdog/level & ahead', groups.dogAhead], ['favourite & ahead', groups.favAhead], ['favourite & not ahead', groups.favNotAhead]] as const) {
  const c = clv(xs), e = clv(xs.filter((r) => !r.oos)), o = clv(xs.filter((r) => r.oos));
  console.log(`| ${l} | ${c.n} | ${f4(c.mean)} [${f4(c.lo)}, ${f4(c.hi)}] | ${f4(e.mean)} (n ${e.n}) | ${f4(o.mean)} (n ${o.n}) |`);
}
process.exit(0);
