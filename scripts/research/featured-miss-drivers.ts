/**
 * Research, READ-ONLY ($0: no AI call, no API call, no write): which pre-match inputs go with the misses of the
 * คู่น่าจับตา list and of the Hybrid AI DAILY picks it is drawn from (owner 2026-12-03: "not luck, find the data that
 * makes the analysis wrong").
 *
 *   npx tsx scripts/research/featured-miss-drivers.ts
 *
 * Population: analysis_predictions DAILY hybrid-ai-v1 SIGNAL settled, prompts v1.6 to v2.1.1, joined to the hybrid_decisions
 * row that made them (its input is what the AI saw at 14:00). Featured = CONFIRMED in featured-ai-v4/v5/v6.
 * Every team feature is turned to the picked team ("us") against the other ("them"); O/U picks only enter the
 * O/U rows. Result y: WIN 1, LOSS 0, half results weight 0.5, PUSH out. "vs market" = y − no-vig market probability
 * of the pick at publish, so 0 means the pick did as well as the price said. 95% CI clustered by pick day.
 */
import { clusteredMean, clusterSums } from '@fp/analysis';
import { createPgDb } from '@fp/database';
import { loadDotEnvFile, loadEnv, NATIONAL_TEAM_COMPETITIONS, pickDay } from '@fp/shared';

loadDotEnvFile();
const db = createPgDb(loadEnv().DATABASE_URL!, { max: 2 });
const SETTLED = ['WIN', 'HALF_WIN', 'PUSH', 'HALF_LOSS', 'LOSS'];
const VERS = ['hybrid-ai-v1.6', 'hybrid-ai-v1.7', 'hybrid-ai-v1.8', 'hybrid-ai-v1.9', 'hybrid-ai-v2.0', 'hybrid-ai-v2.1.1'];
const OOS = Date.parse('2026-11-23T07:00:00Z');

const { rows } = await db.query<Record<string, any>>(
  `select p.id, f.league_id, l.name league, p.market, p.selection, p.line::float8 line, p.odds_at_publish::float8 odds, p.status,
          p.clv::float8 clv, p.market_probability::float8 mp, p.prompt_version pv, f.kickoff_at, f.goals_home gh, f.goals_away ga,
          th.name home, ta.name away, h.decided_at, h.side, h.input, h.votes, h.summary_th,
          (select value_num::float8 from fixture_statistics s where s.fixture_id = f.id and s.team_id = f.home_team_id and s.type = 'expected_goals') xg_h,
          (select value_num::float8 from fixture_statistics s where s.fixture_id = f.id and s.team_id = f.away_team_id and s.type = 'expected_goals') xg_a,
          (select min(elapsed) from fixture_events e where e.fixture_id = f.id and e.type = 'Card' and e.detail ilike '%red%' and e.team_id = f.home_team_id) red_h,
          (select min(elapsed) from fixture_events e where e.fixture_id = f.id and e.type = 'Card' and e.detail ilike '%red%' and e.team_id = f.away_team_id) red_a,
          exists (select 1 from featured_selections fs where fs.prediction_id = p.id and fs.phase = 'CONFIRMED' and fs.version in ('featured-ai-v4','featured-ai-v5','featured-ai-v6')) featured
     from analysis_predictions p
     join fixtures f on f.id = p.fixture_id join leagues l on l.id = f.league_id
     join teams th on th.id = f.home_team_id join teams ta on ta.id = f.away_team_id
     join lateral (
       select * from hybrid_decisions where fixture_id = p.fixture_id and publish_round = p.publish_round and engine_version = p.decision_rule_version
          and status = 'OK' and decided_at <= p.published_at order by decided_at desc, id desc limit 1
     ) h on true
    where p.publish_round = 'DAILY' and p.decision_rule_version = 'hybrid-ai-v1' and p.kind = 'SIGNAL'
      and p.status = any($1::text[]) and p.prompt_version = any($2::text[])`,
  [SETTLED, VERS],
);

const num = (x: any): number | null => (x == null || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));
const pts5 = (t: any) => (t?.last_5?.matches ? (3 * t.last_5.wins + t.last_5.draws) / t.last_5.matches : null);
const sub = (a: number | null, b: number | null) => (a == null || b == null ? null : a - b);

type P = Record<string, any>;
const picks: P[] = rows.map((r) => {
  const i = r.input ?? {};
  const ah = r.market === 'ASIAN_HANDICAP';
  const homePick = r.selection === 'HOME';
  const us = ah ? (homePick ? i.home_team : i.away_team) : null;
  const them = ah ? (homePick ? i.away_team : i.home_team) : null;
  const s = homePick ? 1 : -1;
  const half = r.status === 'HALF_WIN' || r.status === 'HALF_LOSS';
  const y = r.status === 'PUSH' ? null : r.status === 'WIN' || r.status === 'HALF_WIN' ? 1 : 0;
  let xgRead: string | null = null;
  if (r.xg_h != null && r.xg_a != null) {
    const v = ah ? (homePick ? r.xg_h - r.xg_a : r.xg_a - r.xg_h) + r.line : (r.selection === 'OVER' ? 1 : -1) * (r.xg_h + r.xg_a - r.line);
    xgRead = v > 0.25 ? 'for' : v < -0.25 ? 'against' : 'close';
  }
  const ourRed = ah ? (homePick ? r.red_h : r.red_a) : null;
  const theirRed = ah ? (homePick ? r.red_a : r.red_h) : null;
  const mv = i.market?.movement;
  const agree = Array.isArray(r.votes) ? r.votes.filter((v: any) => v.side === r.side).length : null;
  const h2h = i.match_context?.head_to_head;
  const injOf = (side: string) => (i.injuries ?? []).filter((x: any) => x.team === side && (x.recent_starts ?? 0) >= 3).length;
  const rankGap = num(i.comparison?.league_table?.rank?.gap_home_minus_away);
  const elo = num(i.elo_ratings?.home_expected_score);
  const rest = num(i.comparison?.rest_days?.gap_home_minus_away);
  const gd = (t: any, k: string) => num(t?.[k]?.goal_difference_avg);
  const xgd = (t: any, k: string) => num(t?.[k]?.xg_difference_avg);
  const f: Record<string, number | null> = ah
    ? {
        'line of the pick (− = giving)': r.line,
        'market prob of the pick': r.mp,
        'points/game last 5: us − them': sub(pts5(us), pts5(them)),
        'goal diff/game last 10: us − them': sub(gd(us, 'last_10'), gd(them, 'last_10')),
        'xG diff/game last 10: us − them': sub(xgd(us, 'last_10'), xgd(them, 'last_10')),
        'xPts last 10: us − them': sub(num(us?.last_10?.xpts_avg), num(them?.last_10?.xpts_avg)),
        'us finishing luck last 10 (GD − xGD)': sub(gd(us, 'last_10'), xgd(us, 'last_10')),
        'us finishing luck last 5 (GD − xGD)': sub(gd(us, 'last_5'), xgd(us, 'last_5')),
        'them finishing luck last 10 (GD − xGD)': sub(gd(them, 'last_10'), xgd(them, 'last_10')),
        'results ahead of xG: GD gap − xGD gap, last 10': sub(sub(gd(us, 'last_10'), gd(them, 'last_10')), sub(xgd(us, 'last_10'), xgd(them, 'last_10'))),
        'us goal diff vs closing line, last 10': num(us?.last_10?.vs_closing_market?.goal_diff_vs_closing_line_avg),
        'us xG diff vs closing line, last 10': num(us?.last_10?.vs_closing_market?.xg_diff_vs_closing_line_avg),
        'them xG diff vs closing line, last 10': num(them?.last_10?.vs_closing_market?.xg_diff_vs_closing_line_avg),
        'table rank: us − them (+ = us lower in table)': rankGap == null ? null : s * rankGap,
        'Elo expected score of us': elo == null ? null : homePick ? elo : 1 - elo,
        'rest days: us − them': rest == null ? null : s * rest,
        'us missing minutes share': num(us?.absences?.missing_minutes_share),
        'them missing minutes share': num(them?.absences?.missing_minutes_share),
        'us regular starters out (≥3/5 starts)': injOf(homePick ? 'HOME' : 'AWAY'),
        'them regular starters out (≥3/5 starts)': injOf(homePick ? 'AWAY' : 'HOME'),
        '1X2 win-chance move since opening, us (pts)': num(homePick ? mv?.since_opening?.home_win_chance_change_points : mv?.since_opening?.away_win_chance_change_points),
        '1X2 win-chance move last 24h, us (pts)': num(homePick ? mv?.since_day_ago?.home_win_chance_change_points : mv?.since_day_ago?.away_win_chance_change_points),
        'H2H last 5: us wins − them wins': h2h?.matches ? s * ((h2h.home_team_wins ?? 0) - (h2h.home_team_losses ?? 0)) : null,
        'answers agreeing (of 3)': agree,
        'AH bookmakers': num(i.market?.asian_handicap?.bookmakers),
        'hours to kick-off at 14:00': (Date.parse(r.kickoff_at) - Date.parse(r.decided_at)) / 36e5,
      }
    : {};
  const sum = String(r.summary_th ?? '');
  return {
    ...r, f, y, wt: half ? 0.5 : 1, ah, xgRead, day: pickDay(new Date(r.decided_at)).date,
    ourRed75: ourRed != null && ourRed <= 75, theirRed75: theirRed != null && theirRed <= 75,
    national: NATIONAL_TEAM_COMPETITIONS.includes(Number(r.league_id)), oos: Date.parse(r.decided_at) >= OOS,
    citesRank: /อันดับ/.test(sum), citesH2H: /พบกัน|เจอกัน|H2H/.test(sum), citesXg: /xG/i.test(sum),
    citesInj: /บาดเจ็บ|ขาดตัว|ติดโทษ|แบน/.test(sum),
  };
});

const pc = (x: number | null) => (x == null ? '-' : `${(x * 100).toFixed(1)}%`);
const sg = (x: number | null) => (x == null ? '-' : (x >= 0 ? '+' : '') + (x * 100).toFixed(1));
function stat(xs: P[]) {
  const s = xs.filter((p) => p.y != null);
  const hit = clusteredMean(clusterSums(s.map((p) => ({ cluster: p.day, weight: p.wt, value: p.y }))));
  const ex = clusteredMean(clusterSums(s.map((p) => ({ cluster: p.day, weight: p.wt, value: p.y - (p.mp ?? 0.5) }))));
  return { n: xs.length, W: s.filter((p) => p.y === 1).length, L: s.filter((p) => p.y === 0).length, hit: hit.mean, ex: ex.mean, lo: ex.lo, hi: ex.hi };
}
function row(label: string, xs: P[]) {
  const a = stat(xs);
  const flag = a.hi != null && a.hi < 0 ? ' ◀ below market' : a.lo != null && a.lo > 0 ? ' ▶ above market' : '';
  console.log(`| ${label} | ${a.n} | ${a.W}-${a.L} | ${pc(a.hit)} | ${sg(a.ex)} [${sg(a.lo)}, ${sg(a.hi)}]${flag} |`);
}
const head = (t: string) => console.log(`\n### ${t}\n\n| group | n | W-L | hit | vs market, pts [95% CI] |\n|---|---|---|---|---|`);

const all = picks;
const ahs = picks.filter((p) => p.ah);
const feat = picks.filter((p) => p.featured);
console.log(`# Miss drivers\n\nsettled picks ${all.length} (AH ${ahs.length}), featured ${feat.length}, pick days ${new Set(all.map((p) => p.day)).size}`);
head('Overall');
row('all DAILY picks v1.6–v2.1.1', all);
row('v2.1.1', all.filter((p) => p.pv === 'hybrid-ai-v2.1.1'));
row('featured (คู่น่าจับตา) all', feat);
row('featured, v2.1.1', feat.filter((p) => p.pv === 'hybrid-ai-v2.1.1'));
row('featured, from 23 Nov', feat.filter((p) => p.oos));
row('not featured', all.filter((p) => !p.featured));

const post: Array<[string, (p: P) => boolean]> = [
  ['xG supports the pick', (p) => p.xgRead === 'for'],
  ['xG close', (p) => p.xgRead === 'close'],
  ['xG against the pick', (p) => p.xgRead === 'against'],
  ['no xG', (p) => p.xgRead == null],
  ['our red card by 75', (p) => p.ourRed75],
  ['their red card by 75', (p) => p.theirRed75],
];
head('Post-match, featured');
for (const [l, fn] of post) row(l, feat.filter(fn));
head('Post-match, all picks');
for (const [l, fn] of post) row(l, all.filter(fn));

const structure: Array<[string, (p: P) => boolean]> = [
  ['AH favourite (giving)', (p) => p.ah && p.line < 0],
  ['AH level (0)', (p) => p.ah && p.line === 0],
  ['AH underdog (getting)', (p) => p.ah && p.line > 0],
  ['AH giving 1 or more', (p) => p.ah && p.line <= -1],
  ['AH giving 0.25–0.75', (p) => p.ah && p.line < 0 && p.line > -1],
  ['home pick', (p) => p.ah && p.selection === 'HOME'],
  ['away pick', (p) => p.ah && p.selection === 'AWAY'],
  ['O/U', (p) => !p.ah],
  ['national teams', (p) => p.national],
  ['summary cites table rank', (p) => p.citesRank],
  ['summary cites H2H', (p) => p.citesH2H],
  ['summary cites xG', (p) => p.citesXg],
  ['summary cites injuries', (p) => p.citesInj],
];
head('Structure (all / featured)');
for (const [l, fn] of structure) {
  row(`${l} · all`, all.filter(fn));
  row(`${l} · featured`, feat.filter(fn));
}

const names = Object.keys(ahs.find((p) => Object.keys(p.f).length)?.f ?? {});
console.log('\n## Pre-match inputs (AH picks, tertiles)\n');
const summary: Array<{ name: string; spread: number; early: number; late: number; n: number; lo: number | null; hi: number | null }> = [];
for (const nm of names) {
  const xs = ahs.filter((p) => p.f[nm] != null);
  if (xs.length < 60) {
    console.log(`- ${nm}: only ${xs.length} picks with data, skipped`);
    continue;
  }
  const v = xs.map((p) => p.f[nm] as number).sort((a, b) => a - b);
  const c1 = v[Math.floor(v.length / 3)]!;
  const c2 = v[Math.floor((2 * v.length) / 3)]!;
  let lo = xs.filter((p) => p.f[nm] < c1), mid = xs.filter((p) => p.f[nm] >= c1 && p.f[nm] < c2), hi = xs.filter((p) => p.f[nm] >= c2);
  if (c1 === c2) { lo = xs.filter((p) => p.f[nm] < c1); mid = []; hi = xs.filter((p) => p.f[nm] > c1); }
  head(`${nm} (cuts ${c1.toFixed(2)} / ${c2.toFixed(2)})`);
  row(`low`, lo);
  row('middle', mid);
  row(`high`, hi);
  row(`featured low`, lo.filter((p) => p.featured));
  row(`featured high`, hi.filter((p) => p.featured));
  // difference high − low with a crude CI from the two clustered SEs
  const a = stat(lo), b = stat(hi);
  const seA = a.hi != null && a.ex != null ? (a.hi - a.ex) / 1.96 : null, seB = b.hi != null && b.ex != null ? (b.hi - b.ex) / 1.96 : null;
  const d = (b.ex ?? 0) - (a.ex ?? 0);
  const se = seA != null && seB != null ? Math.sqrt(seA ** 2 + seB ** 2) : null;
  const dd = (x: P[], y: P[]) => (stat(y).ex ?? 0) - (stat(x).ex ?? 0);
  summary.push({ name: nm, spread: d, lo: se == null ? null : d - 1.96 * se, hi: se == null ? null : d + 1.96 * se, early: dd(lo.filter((p) => !p.oos), hi.filter((p) => !p.oos)), late: dd(lo.filter((p) => p.oos), hi.filter((p) => p.oos)), n: xs.length });
}
console.log('\n## Summary: high tertile minus low tertile, vs-market points\n\n| input | n | high − low [95% CI] | before 23 Nov | from 23 Nov |\n|---|---|---|---|---|');
for (const s of summary.sort((a, b) => Math.abs(b.spread) - Math.abs(a.spread)))
  console.log(`| ${s.name} | ${s.n} | ${sg(s.spread)} [${sg(s.lo)}, ${sg(s.hi)}] | ${sg(s.early)} | ${sg(s.late)} |`);

// ---------- who gets listed, and form inside each side
const avg = (xs: P[], k: string) => {
  const v = xs.map((p) => p.f[k]).filter((x) => x != null) as number[];
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};
const PG = 'points/game last 5: us − them';
const GDK = 'goal diff/game last 10: us − them';
console.log('\n## Who gets listed (AH picks)\n\n| group | n | favourite share | mean points gap (last 5) | mean GD gap (last 10) |\n|---|---|---|---|---|');
for (const [l, xs] of [['featured', ahs.filter((p) => p.featured)], ['not featured', ahs.filter((p) => !p.featured)]] as const)
  console.log(`| ${l} | ${xs.length} | ${pc(xs.filter((p) => p.line < 0).length / xs.length)} | ${avg(xs, PG)?.toFixed(2)} | ${avg(xs, GDK)?.toFixed(2)} |`);
const sides: Array<[string, (p: P) => boolean]> = [['favourite (giving)', (p) => p.line < 0], ['underdog or level', (p) => p.line >= 0]];
for (const [side, fn] of sides) {
  head(`Points gap last 5 inside ${side}`);
  const xs = ahs.filter(fn);
  row('us ahead by > 0.6 pts/game', xs.filter((p) => p.f[PG] > 0.6));
  row('within ±0.6', xs.filter((p) => p.f[PG] != null && Math.abs(p.f[PG]) <= 0.6));
  row('us behind by > 0.6', xs.filter((p) => p.f[PG] < -0.6));
  row('featured, us ahead by > 0.6', xs.filter((p) => p.featured && p.f[PG] > 0.6));
  row('featured, us not ahead by > 0.6', xs.filter((p) => p.featured && p.f[PG] != null && p.f[PG] <= 0.6));
  row('before 23 Nov, us ahead > 0.6', xs.filter((p) => !p.oos && p.f[PG] > 0.6));
  row('from 23 Nov, us ahead > 0.6', xs.filter((p) => p.oos && p.f[PG] > 0.6));
  row('before 23 Nov, us behind or within', xs.filter((p) => !p.oos && p.f[PG] != null && p.f[PG] <= 0.6));
  row('from 23 Nov, us behind or within', xs.filter((p) => p.oos && p.f[PG] != null && p.f[PG] <= 0.6));
}
const ou: Array<[string, (p: P) => boolean]> = [
  ['OVER', (p) => !p.ah && p.selection === 'OVER'],
  ['UNDER', (p) => !p.ah && p.selection === 'UNDER'],
  ['O/U before 23 Nov', (p) => !p.ah && !p.oos],
  ['O/U from 23 Nov', (p) => !p.ah && p.oos],
];
head('O/U by direction and period');
for (const [l, fn] of ou) row(l, all.filter(fn));
const fl = feat.filter((p) => p.y === 0);
console.log(`\nFeatured losses ${fl.length}: xG for us ${fl.filter((p) => p.xgRead === 'for').length}, close ${fl.filter((p) => p.xgRead === 'close').length}, xG against ${fl.filter((p) => p.xgRead === 'against').length}, our red by 75 ${fl.filter((p) => p.ourRed75).length}`);

console.log('\n## Featured misses, one by one\n\n| day | match | pick | score | xG | read | our red | us luck10 | xGD gap10 | GD gap10 | rank us−them | move 24h |\n|---|---|---|---|---|---|---|---|---|---|---|---|');
const fx = (x: any, d = 2) => (x == null ? '-' : Number(x).toFixed(d));
for (const p of feat.filter((p) => p.y === 0).sort((a, b) => a.day.localeCompare(b.day)))
  console.log(
    `| ${p.day} | ${p.home} v ${p.away} | ${p.ah ? `${p.selection === 'HOME' ? p.home : p.away} ${p.line > 0 ? '+' : ''}${p.line}` : `${p.selection} ${p.line}`} | ${p.gh}-${p.ga} | ${fx(p.xg_h, 1)}-${fx(p.xg_a, 1)} | ${p.xgRead ?? '-'} | ${p.ourRed75 ? 'yes' : ''} | ${fx(p.f['us finishing luck last 10 (GD − xGD)'])} | ${fx(p.f['xG diff/game last 10: us − them'])} | ${fx(p.f['goal diff/game last 10: us − them'])} | ${fx(p.f['table rank: us − them (+ = us lower in table)'], 0)} | ${fx(p.f['1X2 win-chance move last 24h, us (pts)'], 1)} |`,
  );
process.exit(0);
