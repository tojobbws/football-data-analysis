/**
 * Research, READ-ONLY ($0: no AI call, no API call, no write). Owner 2026-12-12: "study every version back to the start
 * and find hypotheses for why the picks are wrong".
 *
 *   npx tsx scripts/research/pick-miss-study.ts > docs/research/pick-miss-study-2026-12-12.out.md
 *
 * Population: every settled Asian-handicap SIGNAL pick, one per fixture (its newest published settled pick), from the
 * first rules engine (rules-v0.2, Oct 2026) to Hybrid AI v2.1.1. Eras:
 *   R   rules-v0.2..v0.6 (Oct)          H1  hybrid v1..v2.0 (26 Oct..16 Nov)
 *   H2a v2.1.1 to 29 Nov                 H2b v2.1.1 from 30 Nov (after the H1-H3 pre-registration)
 * y = 1 win / 0 loss, halves as half weight, push out. edge = fair hit - mean no-vig market probability of the pick
 * (0 = did as well as the price said). Units at odds_at_publish, CLV as stored, 95% CI clustered by pick day.
 * A lead "holds" only when its edge has the same sign in every era with n >= 20 there (printed as a column).
 *
 * Section 1 needs no AI input (all eras). Section 2 reads hybrid_decisions.input (what the AI saw at decision time),
 * turned to the picked team ("us") against the other ("them"). Section 3 splits the losses into misread / unlucky.
 */
import { clusteredMean, clusterSums, unitsFor, type Outcome } from '@fp/analysis';
import { createPgDb } from '@fp/database';
import { loadDotEnvFile, loadEnv, NATIONAL_TEAM_COMPETITIONS, pickDay } from '@fp/shared';

loadDotEnvFile();
const db = createPgDb(loadEnv().DATABASE_URL!, { max: 2 });
const SETTLED = ['WIN', 'HALF_WIN', 'PUSH', 'HALF_LOSS', 'LOSS'];
const PRE = Date.parse('2026-11-30T07:00:00Z');
const LISTS = ['featured-ai-v8', 'featured-ai-v6', 'featured-ai-v5', 'featured-ai-v4', 'featured-ai-v3', 'featured-ai-v2', 'featured-ai-v1', 'featured-v2'];

const { rows } = await db.query<Record<string, any>>(
  `with p as (
     select distinct on (fixture_id) * from analysis_predictions
      where kind = 'SIGNAL' and market = 'ASIAN_HANDICAP' and status = any($1::text[])
      order by fixture_id, published_at desc, id desc)
   select p.id, p.fixture_id, p.selection, p.line::float8 line, p.odds_at_publish::float8 odds, p.status, p.clv::float8 clv,
          p.market_probability::float8 mp, p.signal_strength conf, p.decision_rule_version engine, p.prompt_version pv, p.publish_round,
          p.published_at, f.kickoff_at, f.league_id, l.name league, f.home_team_id, f.away_team_id,
          coalesce(f.ft_home, f.goals_home) gh, coalesce(f.ft_away, f.goals_away) ga,
          (select importance from league_importance li where li.league_id = f.league_id and li.season in (0, f.season) order by li.season desc limit 1) imp,
          (select value_num::float8 from fixture_statistics s where s.fixture_id = f.id and s.team_id = f.home_team_id and s.type = 'expected_goals') xg_h,
          (select value_num::float8 from fixture_statistics s where s.fixture_id = f.id and s.team_id = f.away_team_id and s.type = 'expected_goals') xg_a,
          (select min(elapsed) from fixture_events e where e.fixture_id = f.id and e.type = 'Card' and e.detail ilike '%red%' and e.team_id = f.home_team_id) red_h,
          (select min(elapsed) from fixture_events e where e.fixture_id = f.id and e.type = 'Card' and e.detail ilike '%red%' and e.team_id = f.away_team_id) red_a,
          (select json_agg(json_build_object('m', elapsed, 't', team_id)) from fixture_events e where e.fixture_id = f.id and e.type = 'Goal' and e.detail <> 'Missed Penalty' and elapsed <= 90) goals,
          h.input, h.votes, h.summary_th, h.decided_at
     from p join fixtures f on f.id = p.fixture_id join leagues l on l.id = f.league_id
     left join lateral (
       select * from hybrid_decisions where p.decision_rule_version = 'hybrid-ai-v1' and fixture_id = p.fixture_id and publish_round = p.publish_round
          and engine_version = p.decision_rule_version and status = 'OK' and decided_at <= p.published_at order by decided_at desc, id desc limit 1
     ) h on true`,
  [SETTLED],
);
const sel = (await db.query<Record<string, any>>(`select football_date::text d, version, fixture_id from featured_selections where rank is not null and version = any($1)`, [LISTS])).rows;
const byDay = new Map<string, Record<string, any>[]>();
for (const r of sel) { const k = r.d.slice(0, 10); byDay.set(k, [...(byDay.get(k) ?? []), r]); }
const listed = new Set<number>();
for (const [, rs] of byDay) { const v = LISTS.find((x) => rs.some((r) => r.version === x)); rs.filter((r) => r.version === v).forEach((r) => listed.add(Number(r.fixture_id))); }

// ------------------------------------------------------------------ features
const num = (x: any) => (x == null || x === '' || Number.isNaN(Number(x)) ? null : Number(x));
const ahOutcome = (margin: number, line: number) => { const v = margin + line; return v > 0.25 ? 1 : v >= 0.25 ? 0.75 : v > 0 ? 0.75 : v === 0 ? 0.5 : v >= -0.25 ? 0.25 : 0; };
type P = Record<string, any>;
const picks: P[] = rows.map((r) => {
  const home = r.selection === 'HOME';
  const era = !String(r.engine).startsWith('hybrid') ? 'R' : r.pv !== 'hybrid-ai-v2.1.1' ? 'H1' : Date.parse(r.decided_at ?? r.published_at) < PRE ? 'H2a' : 'H2b';
  const day = pickDay(new Date(r.decided_at ?? r.published_at)).date;
  const side = r.line < 0 ? 'FAV' : r.line > 0 ? 'DOG' : 'LEVEL';
  const usG = home ? r.gh : r.ga, themG = home ? r.ga : r.gh;
  // post-match
  let xgRead: string | null = null, xgMargin: number | null = null;
  if (r.xg_h != null && r.xg_a != null) { xgMargin = (home ? r.xg_h - r.xg_a : r.xg_a - r.xg_h); const v = xgMargin + r.line; xgRead = v > 0.25 ? 'for' : v < -0.25 ? 'against' : 'close'; }
  const usTeam = home ? r.home_team_id : r.away_team_id;
  const ourRed = home ? r.red_h : r.red_a, theirRed = home ? r.red_a : r.red_h;
  let at75: number | null = null;
  if (Array.isArray(r.goals)) { let m = 0; for (const g of r.goals) if (g.m <= 75) m += Number(g.t) === Number(usTeam) ? 1 : -1; at75 = ahOutcome(m, r.line); }
  const fin = usG == null ? null : ahOutcome(usG - themG, r.line);
  const lateSwing = at75 == null || fin == null ? null : at75 >= 0.5 && fin < 0.5 ? 'late lost' : at75 < 0.5 && fin >= 0.5 ? 'late won' : at75 > 0.5 && fin === 0.5 ? 'late lost' : 'none';
  // pre-match input (hybrid only)
  const I = r.input;
  const T = (t: 'us' | 'them') => (I ? I[(t === 'us') === home ? 'home_team' : 'away_team'] : null);
  const us = T('us'), them = T('them');
  const l5 = (t: any, k: string) => num(t?.last_5?.[k]);
  const xgd = (t: any) => (l5(t, 'xg_for_avg') != null && l5(t, 'xg_against_avg') != null ? l5(t, 'xg_for_avg')! - l5(t, 'xg_against_avg')! : null);
  const gd = (t: any) => (l5(t, 'goals_for_avg') != null && l5(t, 'goals_against_avg') != null ? l5(t, 'goals_for_avg')! - l5(t, 'goals_against_avg')! : null);
  const luck = (t: any) => (l5(t, 'points_avg_same_matches') != null && l5(t, 'xpts_avg') != null ? l5(t, 'points_avg_same_matches')! - l5(t, 'xpts_avg')! : null);
  const pts5 = (t: any) => { const w = num(t?.last_5?.wins), d = num(t?.last_5?.draws), m = num(t?.last_5?.matches); return w == null || d == null || !m ? null : (3 * w + d) / m; };
  // xG-implied cover: half the gap of the two sides' xG differences, home edge 0.3, plus our line
  const xgEdge = xgd(us) != null && xgd(them) != null ? (xgd(us)! - xgd(them)!) / 2 + (home ? 0.3 : -0.3) + r.line : null;
  const formEdge = pts5(us) != null && pts5(them) != null ? pts5(us)! - pts5(them)! : null;
  const rank = (t: any) => num(t?.league_table?.rank);
  const vcm = (t: any) => num(t?.last_5?.vs_closing_market?.goal_diff_vs_closing_line_avg);
  const xvcm = (t: any) => num(t?.last_5?.vs_closing_market?.xg_diff_vs_closing_line_avg);
  const elo = num(I?.elo_ratings?.home_expected_score);
  const agree = Array.isArray(r.votes) ? r.votes.filter((v: any) => String(v.side) === (side === 'FAV' ? 'FAVORITE' : side === 'DOG' ? 'UNDERDOG' : v.side)).length : null;
  const mv = I?.market?.movement;
  const hpOpen = num(mv?.opening?.handicap_home_probability_no_vig), hpNow = num(mv?.now?.handicap_home_probability_no_vig);
  const move = hpOpen != null && hpNow != null && mv?.opening?.handicap_home_line === mv?.now?.handicap_home_line ? (home ? 1 : -1) * (hpNow - hpOpen) : null;
  const miss = (t: any) => num(t?.absences?.missing_goals_share);
  const s = String(r.summary_th ?? '');
  return {
    ...r, era, day, side, home, listed: listed.has(Number(r.fixture_id)), national: NATIONAL_TEAM_COMPETITIONS.includes(Number(r.league_id)),
    xgRead, xgMargin, ourRed75: ourRed != null && ourRed <= 75, theirRed75: theirRed != null && theirRed <= 75, lateSwing,
    koHour: (new Date(r.kickoff_at).getUTCHours() + 7) % 24,
    xgEdge, formEdge, luckUs: luck(us), luckThem: luck(them), gdUs: gd(us), gdThem: gd(them), xgdUs: xgd(us), xgdThem: xgd(them),
    rankUs: rank(us), rankThem: rank(them), vcmUs: vcm(us), vcmThem: vcm(them), xvcmUs: xvcm(us),
    eloUs: elo == null ? null : home ? elo : 1 - elo, agree, move, restDiff: num(us?.rest_days_before_this_match) != null && num(them?.rest_days_before_this_match) != null ? num(us.rest_days_before_this_match)! - num(them.rest_days_before_this_match)! : null,
    missUs: miss(us), missThem: miss(them), h2h: I?.match_context?.head_to_head ?? null,
    citesRank: /อันดับ/.test(s), citesForm: /ฟอร์ม|ชนะ \d|ไม่แพ้/.test(s), citesXg: /xG|โอกาสยิง|คุณภาพโอกาส/.test(s), citesHome: /ในบ้าน|เจ้าบ้าน|สนามเหย้า/.test(s),
    hasInput: !!I,
  };
});

// ------------------------------------------------------------------ table helpers
const ERAS = ['R', 'H1', 'H2a', 'H2b'];
const pc = (x: number | null) => (x == null ? '-' : `${(x * 100).toFixed(1)}`);
const sg = (x: number | null, d = 1) => (x == null ? '-' : (x >= 0 ? '+' : '') + x.toFixed(d));
function agg(xs: P[]) {
  let pts = 0, w = 0, mp = 0, W = 0, L = 0, Pu = 0;
  for (const r of xs) {
    if (r.status === 'PUSH') { Pu++; continue; }
    const wt = r.status === 'HALF_WIN' || r.status === 'HALF_LOSS' ? 0.5 : 1;
    w += wt; mp += (r.mp ?? 0.5) * wt;
    if (r.status === 'WIN' || r.status === 'HALF_WIN') { pts += wt; W++; } else L++;
  }
  const u = clusteredMean(clusterSums(xs.filter((r) => r.odds != null).map((r) => ({ cluster: r.day, value: unitsFor(r.status as Outcome, r.odds) }))));
  const e = clusteredMean(clusterSums(xs.filter((r) => r.status !== 'PUSH').map((r) => ({ cluster: r.day, weight: r.status === 'HALF_WIN' || r.status === 'HALF_LOSS' ? 0.5 : 1, value: ((r.status === 'WIN' || r.status === 'HALF_WIN') ? 1 : 0) - (r.mp ?? 0.5) }))));
  return { n: xs.length, W, L, Pu, hit: w ? pts / w : null, mkt: w ? mp / w : null, edge: w ? (pts - mp) / w : null, u, e };
}
function table(title: string, xs: P[], groups: Array<[string, (p: P) => boolean]>, eras = ERAS) {
  console.log(`\n### ${title}\n\n| group | n | W-L-P | hit | mkt | edge [95% CI] | units/pick | ${eras.map((e) => `edge ${e} (n)`).join(' | ')} | same sign |\n|---|---|---|---|---|---|---|${eras.map(() => '---').join('|')}|---|`);
  for (const [lab, f] of groups) {
    const g = xs.filter(f); if (!g.length) continue;
    const a = agg(g);
    const per = eras.map((e) => { const s = g.filter((p) => p.era === e); return { e, a: s.length ? agg(s) : null }; });
    const big = per.filter((x) => x.a && x.a.n >= 20 && x.a.edge != null);
    const same = big.length >= 2 && (big.every((x) => x.a!.edge! > 0) || big.every((x) => x.a!.edge! < 0)) ? (big[0]!.a!.edge! > 0 ? `yes + (${big.length})` : `yes − (${big.length})`) : big.length < 2 ? 'n<20' : 'no';
    console.log(`| ${lab} | ${a.n} | ${a.W}-${a.L}-${a.Pu} | ${pc(a.hit)} | ${pc(a.mkt)} | ${sg(a.edge! * 100)} [${sg(a.e.lo == null ? null : a.e.lo * 100)}, ${sg(a.e.hi == null ? null : a.e.hi * 100)}] | ${sg(a.u.mean, 3)} | ${per.map((x) => (x.a ? `${sg(x.a.edge! * 100)} (${x.a.n})` : '-')).join(' | ')} | ${same} |`);
  }
}
const bins = (key: string, cuts: number[], fmt = (x: number) => String(x)): Array<[string, (p: P) => boolean]> => {
  const out: Array<[string, (p: P) => boolean]> = [];
  out.push([`${key} < ${fmt(cuts[0]!)}`, (p) => p[key] != null && p[key] < cuts[0]!]);
  for (let i = 1; i < cuts.length; i++) out.push([`${key} ${fmt(cuts[i - 1]!)}..${fmt(cuts[i]!)}`, (p) => p[key] != null && p[key] >= cuts[i - 1]! && p[key] < cuts[i]!]);
  out.push([`${key} >= ${fmt(cuts.at(-1)!)}`, (p) => p[key] != null && p[key] >= cuts.at(-1)!]);
  out.push([`${key} missing`, (p) => p[key] == null]);
  return out;
};

// ------------------------------------------------------------------ 0. population
console.log('# Pick miss study (all versions), read-only\n');
console.log('| era | engine / prompt | picks | first day | last day |\n|---|---|---|---|---|');
for (const e of ERAS) { const s = picks.filter((p) => p.era === e); const d = s.map((p) => p.day).sort(); console.log(`| ${e} | ${[...new Set(s.map((p) => p.pv ?? p.engine))].join(', ')} | ${s.length} | ${d[0]} | ${d.at(-1)} |`); }

// ------------------------------------------------------------------ 1. all eras, no AI input needed
console.log('\n## 1. Every era (no AI input needed)');
table('Headline', picks, [['all', () => true], ['คู่น่าจับตา (listed)', (p) => p.listed], ['not listed', (p) => !p.listed], ['clubs', (p) => !p.national], ['national teams', (p) => p.national]]);
table('Side and line', picks, [
  ['favourite (gives goals)', (p) => p.side === 'FAV'], ['level (0)', (p) => p.side === 'LEVEL'], ['underdog (gets goals)', (p) => p.side === 'DOG'],
  ['fav −0.25/−0.5', (p) => p.line <= -0.25 && p.line >= -0.5], ['fav −0.75/−1', (p) => p.line <= -0.75 && p.line >= -1], ['fav −1.25 or more', (p) => p.line <= -1.25],
  ['dog +0.25/+0.5', (p) => p.line >= 0.25 && p.line <= 0.5], ['dog +0.75/+1', (p) => p.line >= 0.75 && p.line <= 1], ['dog +1.25 or more', (p) => p.line >= 1.25],
]);
table('Home / away of the picked team', picks, [['home fav', (p) => p.home && p.side === 'FAV'], ['away fav', (p) => !p.home && p.side === 'FAV'], ['home dog', (p) => p.home && p.side === 'DOG'], ['away dog', (p) => !p.home && p.side === 'DOG'], ['home level', (p) => p.home && p.side === 'LEVEL'], ['away level', (p) => !p.home && p.side === 'LEVEL']]);
table('Listed × side', picks, [['listed fav', (p) => p.listed && p.side === 'FAV'], ['listed level', (p) => p.listed && p.side === 'LEVEL'], ['listed dog', (p) => p.listed && p.side === 'DOG'], ['unlisted fav', (p) => !p.listed && p.side === 'FAV'], ['unlisted dog', (p) => !p.listed && p.side === 'DOG']]);
table('League importance', picks, [['>= 80 (big leagues, UCL)', (p) => (p.imp ?? 30) >= 80], ['50..79', (p) => (p.imp ?? 30) >= 50 && (p.imp ?? 30) < 80], ['< 50', (p) => (p.imp ?? 30) < 50]]);
table('Big leagues × side', picks, [['imp >= 80 fav', (p) => (p.imp ?? 30) >= 80 && p.side === 'FAV'], ['imp >= 80 dog/level', (p) => (p.imp ?? 30) >= 80 && p.side !== 'FAV'], ['imp < 80 fav', (p) => (p.imp ?? 30) < 80 && p.side === 'FAV'], ['imp < 80 dog/level', (p) => (p.imp ?? 30) < 80 && p.side !== 'FAV']]);
table('Price of the pick', picks, bins('mp', [0.45, 0.5, 0.55], (x) => x.toFixed(2)));
table('Kick-off hour (Thai)', picks, [['00-05', (p) => p.koHour < 6], ['06-13', (p) => p.koHour >= 6 && p.koHour < 14], ['14-20', (p) => p.koHour >= 14 && p.koHour < 21], ['21-23', (p) => p.koHour >= 21]]);
table('CLV (after the fact)', picks, [['CLV < −2%', (p) => p.clv != null && p.clv < -0.02], ['−2%..0', (p) => p.clv != null && p.clv >= -0.02 && p.clv < 0], ['0..+2%', (p) => p.clv != null && p.clv >= 0 && p.clv < 0.02], ['>= +2%', (p) => p.clv != null && p.clv >= 0.02], ['no CLV', (p) => p.clv == null]]);

// ------------------------------------------------------------------ 3. what the losses were (post-match)
console.log('\n## 3. What the losses were (post-match, every era)');
table('By post-match xG read', picks, [['xG supports', (p) => p.xgRead === 'for'], ['xG close', (p) => p.xgRead === 'close'], ['xG against', (p) => p.xgRead === 'against'], ['no xG', (p) => p.xgRead == null]]);
for (const side of ['FAV', 'DOG', 'LEVEL']) {
  const s = picks.filter((p) => p.side === side && p.xgRead);
  const c = (f: (p: P) => boolean) => s.filter(f).length;
  console.log(`\n${side}: xG read rate ${pc(c((p) => p.xgRead === 'for') / Math.max(1, c((p) => p.xgRead !== 'close')))} (for ${c((p) => p.xgRead === 'for')}, against ${c((p) => p.xgRead === 'against')}, close ${c((p) => p.xgRead === 'close')})`);
  for (const e of ERAS) { const t = s.filter((p) => p.era === e); const f = t.filter((p) => p.xgRead === 'for').length, a = t.filter((p) => p.xgRead === 'against').length; if (t.length) console.log(`  ${e}: ${pc(f / Math.max(1, f + a))} of ${f + a}`); }
}
const losses = picks.filter((p) => p.status === 'LOSS' || p.status === 'HALF_LOSS');
const lc = (f: (p: P) => boolean) => losses.filter(f).length;
console.log(`\nLosses ${losses.length}: xG against (misread) ${lc((p) => p.xgRead === 'against')}, xG close ${lc((p) => p.xgRead === 'close')}, xG for (unlucky) ${lc((p) => p.xgRead === 'for')}, no xG ${lc((p) => p.xgRead == null)}; our red by 75′ ${lc((p) => p.ourRed75)}; lost after 75′ ${lc((p) => p.lateSwing === 'late lost')}`);
table('Late swings (score at 75′ vs 90′)', picks, [['decided by 75′', (p) => p.lateSwing === 'none'], ['lost after 75′', (p) => p.lateSwing === 'late lost'], ['won after 75′', (p) => p.lateSwing === 'late won']]);
for (const side of ['FAV', 'DOG']) { const s = picks.filter((p) => p.side === side && p.lateSwing); console.log(`${side}: lost after 75′ ${s.filter((p) => p.lateSwing === 'late lost').length}, won after 75′ ${s.filter((p) => p.lateSwing === 'late won').length} of ${s.length}`); }
table('Red cards by 75′', picks, [['our red', (p) => p.ourRed75], ['their red', (p) => p.theirRed75], ['none', (p) => !p.ourRed75 && !p.theirRed75]]);

// ------------------------------------------------------------------ 2. hybrid: what the AI saw
const hy = picks.filter((p) => p.hasInput);
const HE = ['H1', 'H2a', 'H2b'];
console.log(`\n## 2. Hybrid picks: what the AI saw (${hy.length} with input)`);
table('xG-implied cover (xgEdge: last-5 xG differences / 2 + 0.3 home edge + line; > 0 = xG says our side covers)', hy, bins('xgEdge', [-0.5, 0, 0.5], (x) => x.toFixed(1)), HE);
for (const side of ['FAV', 'DOG']) table(`${side} × xgEdge`, hy.filter((p) => p.side === side), bins('xgEdge', [-0.5, 0, 0.5], (x) => x.toFixed(1)), HE);
table('Form edge (points per game, last 5, us − them)', hy, bins('formEdge', [-0.5, 0.5, 1.2], (x) => x.toFixed(1)), HE);
table('FAV: form edge', hy.filter((p) => p.side === 'FAV'), bins('formEdge', [0, 0.8, 1.5], (x) => x.toFixed(1)), HE);
table('Form says one thing, xG another', hy, [
  ['form for us, xG against (formEdge > 0.5, xgEdge < 0)', (p) => p.formEdge != null && p.xgEdge != null && p.formEdge > 0.5 && p.xgEdge < 0],
  ['form for us, xG for', (p) => p.formEdge != null && p.xgEdge != null && p.formEdge > 0.5 && p.xgEdge >= 0],
  ['form against us, xG for', (p) => p.formEdge != null && p.xgEdge != null && p.formEdge < -0.5 && p.xgEdge >= 0],
  ['form against us, xG against', (p) => p.formEdge != null && p.xgEdge != null && p.formEdge < -0.5 && p.xgEdge < 0],
], HE);
table('Our luck: points − xPTS, last 5 (> 0 = results ran above chances)', hy, bins('luckUs', [-0.3, 0.3], (x) => x.toFixed(1)), HE);
table('Their luck', hy, bins('luckThem', [-0.3, 0.3], (x) => x.toFixed(1)), HE);
table('FAV: our luck', hy.filter((p) => p.side === 'FAV'), bins('luckUs', [-0.3, 0.3], (x) => x.toFixed(1)), HE);
table('Our results vs the closing line, last 5 (goal diff vs line; > 0 = beat the market)', hy, bins('vcmUs', [-0.5, 0, 0.5], (x) => x.toFixed(1)), HE);
table('FAV: our results vs closing line', hy.filter((p) => p.side === 'FAV'), bins('vcmUs', [-0.5, 0, 0.5], (x) => x.toFixed(1)), HE);
table('Table rank (us − them; < 0 = we are higher)', hy.filter((p) => p.rankUs != null && p.rankThem != null).map((p) => ({ ...p, rankGap: p.rankUs - p.rankThem })), bins('rankGap', [-8, -3, 3, 8]), HE);
table('Elo expected score of our side', hy, bins('eloUs', [0.45, 0.55, 0.65], (x) => x.toFixed(2)), HE);
table('Votes agreeing', hy, [['3/3', (p) => p.agree === 3], ['2/3', (p) => p.agree === 2], ['single answer', (p) => p.agree == null || p.agree < 2]], HE);
table('Side × votes', hy, [['fav 3/3', (p) => p.side === 'FAV' && p.agree === 3], ['fav 2/3', (p) => p.side === 'FAV' && p.agree === 2], ['dog 3/3', (p) => p.side === 'DOG' && p.agree === 3], ['dog 2/3', (p) => p.side === 'DOG' && p.agree === 2], ['level 3/3', (p) => p.side === 'LEVEL' && p.agree === 3], ['level 2/3', (p) => p.side === 'LEVEL' && p.agree === 2]], HE);
table('Confidence label', hy, [['LEAN (LOW)', (p) => p.conf === 'LEAN'], ['MEDIUM', (p) => p.conf === 'MEDIUM'], ['STRONG / HIGH', (p) => p.conf !== 'LEAN' && p.conf !== 'MEDIUM']], HE);
table('Market move toward our side before the decision', hy, [['toward us > 1 pt', (p) => p.move != null && p.move > 0.01], ['flat', (p) => p.move != null && Math.abs(p.move) <= 0.01], ['against us > 1 pt', (p) => p.move != null && p.move < -0.01], ['line moved / missing', (p) => p.move == null]], HE);
table('Rest days (us − them)', hy, bins('restDiff', [-2, 2]), HE);
table('Missing goal share of our absentees', hy, bins('missUs', [0.1, 0.25], (x) => x.toFixed(2)), HE);
table('What the summary argues from (Thai text)', hy, [
  ['cites table rank', (p) => p.citesRank], ['cites form', (p) => p.citesForm], ['cites xG / chances', (p) => p.citesXg], ['cites home', (p) => p.citesHome],
  ['fav citing rank', (p) => p.side === 'FAV' && p.citesRank], ['fav not citing rank', (p) => p.side === 'FAV' && !p.citesRank],
  ['fav citing xG', (p) => p.side === 'FAV' && p.citesXg], ['fav not citing xG', (p) => p.side === 'FAV' && !p.citesXg],
], HE);
// ------------------------------------------------------------------ 4. the −0.75/−1 favourite band: by how much did it win?
{
  const band = picks.filter((p) => p.line <= -0.75 && p.line >= -1 && p.gh != null);
  const mg = (p: P) => (p.home ? p.gh - p.ga : p.ga - p.gh);
  const dist: Record<string, number> = {};
  for (const p of band) { const m = mg(p); const k = m >= 3 ? 'won by 3+' : m === 2 ? 'won by 2' : m === 1 ? 'won by 1' : m === 0 ? 'draw' : 'lost'; dist[k] = (dist[k] ?? 0) + 1; }
  console.log('\n## 4. Favourite −0.75/−1: final margin of the picked team\n');
  console.log(Object.entries(dist).map(([k, v]) => `${k}: ${v} (${((v / band.length) * 100).toFixed(0)}%)`).join(' · '), `of ${band.length}`);
  const st: Record<string, number> = {};
  for (const p of band) st[p.status] = (st[p.status] ?? 0) + 1;
  console.log('status:', JSON.stringify(st));
  table('fav −0.75/−1 by line', band, [['−0.75', (p) => p.line === -0.75], ['−1', (p) => p.line === -1]]);
  table('fav −0.75/−1 by votes', band, [['3/3', (p) => p.agree === 3], ['2/3', (p) => p.agree === 2]]);
}
console.log(`\nsettled AH picks ${picks.length}; with AI input ${hy.length}; listed ${picks.filter((p) => p.listed).length}`);
await db.close();
process.exit(0);
