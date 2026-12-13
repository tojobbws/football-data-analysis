/**
 * Research, READ-ONLY ($0): which decision-time facts separate good คู่น่าจับตา candidates from bad ones.
 *
 *   npx tsx scripts/research/featured-criteria-sweep.ts
 *
 * Pool: every settled DAILY hybrid-ai SIGNAL pick on the Asian handicap (not VOID, written for the current kick-off), all prompt
 * versions. Each bucket shows n, hit (half = half), edge = hit minus the published no-vig market probability (pts), flat units per
 * pick at the published price, and mean CLV, in two eras: A = decided before the 30 Nov 2026 run, B = from it. A fact counts as a
 * lead only when both eras agree in sign on edge AND units with n >= 25 in each.
 */
import { pointsPerGame, unitsFor, type Outcome } from '@fp/analysis';
import { createPgDb } from '@fp/database';
import { loadDotEnvFile, loadEnv, pickDay } from '@fp/shared';

loadDotEnvFile();
const db = createPgDb(loadEnv().DATABASE_URL!, { max: 2 });
await db.query('set session characteristics as transaction read only');
const CUT = Date.parse('2026-11-30T07:00:00Z');
const BIG5 = [39, 140, 78, 135, 61];
const EXCLUDED = [296, 1129, 536, 36, 7];

const { rows } = await db.query<Record<string, any>>(
  `select p.id, p.fixture_id, f.league_id, p.selection, p.line::float8 line, p.odds_at_publish::float8 odds, p.status, p.clv::float8 clv,
          p.market_probability::float8 mp, p.signal_strength conf, h.prompt_version pv, h.decided_at, f.kickoff_at,
          (select count(*) from jsonb_array_elements(h.votes) v where v->>'side' = h.side and v->>'confidence' = 'HIGH') vh,
          (select count(*) from jsonb_array_elements(h.votes) v where v->>'side' = h.side and v->>'confidence' in ('MEDIUM','HIGH')) vm,
          coalesce(jsonb_array_length(h.input->'data_quality'->'missing'), 0) gaps,
          h.input->'home_team'->'last_5' h5, h.input->'away_team'->'last_5' a5,
          h.input->'comparison'->'last_10' c10, h.input->'comparison'->'league_table' tbl,
          (h.input->'market'->'movement'->'opening'->>'handicap_home_probability_no_vig')::float8 open_hp,
          (h.input->'market'->'movement'->'now'->>'handicap_home_probability_no_vig')::float8 now_hp,
          (h.input->'market'->'movement'->'opening'->>'handicap_home_line')::float8 open_hl,
          (h.input->'market'->'movement'->'now'->>'handicap_home_line')::float8 now_hl,
          (h.input->'elo_ratings'->>'home_expected_score')::float8 elo_hx,
          case when h.votes is null then null else (select count(*) from jsonb_array_elements(h.votes) v where v->>'side' = h.side) end agree
     from analysis_predictions p join fixtures f on f.id = p.fixture_id
     join lateral (select * from hybrid_decisions where fixture_id = p.fixture_id and publish_round = p.publish_round and engine_version = p.decision_rule_version
                     and status = 'OK' and decided_at <= p.published_at order by decided_at desc, id desc limit 1) h on true
    where p.publish_round = 'DAILY' and p.decision_rule_version = 'hybrid-ai-v1' and p.kind = 'SIGNAL' and p.market = 'ASIAN_HANDICAP'
      and p.status in ('WIN','HALF_WIN','PUSH','HALF_LOSS','LOSS') and abs(extract(epoch from (p.kickoff_at - f.kickoff_at))) <= 12 * 3600`,
);

export type Pk = Record<string, any>;
const picks: Pk[] = rows.map((r) => {
  const home = r.selection === 'HOME', s = home ? 1 : -1;
  const us = pointsPerGame(home ? r.h5 : r.a5), them = pointsPerGame(home ? r.a5 : r.h5);
  const xf = r.c10?.xg_for_avg, xa = r.c10?.xg_against_avg;
  const xg10 = xf && xa && [xf.home, xf.away, xa.home, xa.away].every((v: any) => v != null) ? s * ((xf.home - xa.home) - (xf.away - xa.away)) : null;
  const rk = r.tbl?.rank; const rank = rk && rk.home != null && rk.away != null ? s * (rk.away - rk.home) : null; // >0: picked side higher in the table
  const move = r.open_hp != null && r.now_hp != null && r.open_hl === r.now_hl ? s * (r.now_hp - r.open_hp) : null;
  const pts = r.status === 'WIN' ? 1 : r.status === 'HALF_WIN' ? 0.75 : r.status === 'PUSH' ? 0.5 : r.status === 'HALF_LOSS' ? 0.25 : 0;
  return {
    ...r, era: Date.parse(r.decided_at) < CUT ? 'A' : 'B', day: pickDay(new Date(r.decided_at)).date,
    form5: us == null || them == null ? null : us - them, xg10, rank, move,
    eloPick: r.elo_hx == null ? null : home ? r.elo_hx : 1 - r.elo_hx,
    units: r.odds == null ? null : unitsFor(r.status as Outcome, r.odds), pts,
    big5: BIG5.includes(r.league_id), excluded: EXCLUDED.includes(r.league_id), home,
  };
});

type St = { n: number; hit: number; edge: number; u: number; clv: number | null };
export function stat(xs: Pk[]): St {
  const n = xs.length; if (!n) return { n, hit: NaN, edge: NaN, u: NaN, clv: null };
  // hit on decided stakes: push = no result, half = half
  let w = 0, d = 0; for (const x of xs) { if (x.status === 'PUSH') continue; const k = x.status.startsWith('HALF') ? 0.5 : 1; d += k; if (x.status === 'WIN' || x.status === 'HALF_WIN') w += k; }
  const mpx = xs.filter((x) => x.mp != null && x.status !== 'PUSH');
  const hit = d ? w / d : NaN;
  const edge = mpx.length ? hit - mpx.reduce((a, x) => a + x.mp, 0) / mpx.length : NaN;
  const ux = xs.filter((x) => x.units != null), cx = xs.filter((x) => x.clv != null);
  return { n, hit, edge, u: ux.reduce((a, x) => a + x.units, 0) / (ux.length || 1), clv: cx.length ? cx.reduce((a, x) => a + x.clv, 0) / cx.length : null };
}
const f = (v: number | null, k = 1, dp = 1) => (v == null || Number.isNaN(v) ? '-' : (v * k >= 0 ? '+' : '') + (v * k).toFixed(dp));
const cell = (s: St) => `${s.n} · ${Number.isNaN(s.hit) ? '-' : (100 * s.hit).toFixed(0) + '%'} · ${f(s.edge, 100)} · ${f(s.u, 1, 2)}u · ${f(s.clv, 100, 1)}%`;

const FACTS: [string, (p: Pk) => string | null][] = [
  ['line zone', (p) => (p.line <= -0.75 ? '1 fav -0.75 or deeper' : p.line < 0 ? '2 fav -0.25/-0.5' : p.line === 0 ? '3 level 0' : p.line <= 1 ? '4 dog +0.25..+1' : '5 dog +1.25 or more')],
  ['votes', (p) => (p.agree == null ? null : p.agree >= 3 ? '3/3' : '2/3')],
  ['zone × votes', (p) => (p.agree == null ? null : (p.line <= -0.75 ? 'fav deep' : p.line < 0 ? 'fav mild' : 'level/dog') + ' ' + (p.agree >= 3 ? '3/3' : '2/3'))],
  ['form pts last 5 (pick − opp)', (p) => (p.form5 == null ? null : p.form5 > 0.6 ? '1 ahead > 0.6' : p.form5 >= 0 ? '2 level/slightly ahead' : '3 behind')],
  ['pre-match xG diff last 10', (p) => (p.xg10 == null ? null : p.xg10 >= 0.3 ? '1 pick better' : p.xg10 <= -0.3 ? '3 opp better' : '2 close')],
  ['table rank', (p) => (p.rank == null ? null : p.rank >= 5 ? '1 pick 5+ places higher' : p.rank <= -5 ? '3 pick 5+ places lower' : '2 within 4 places')],
  ['Elo expected for pick', (p) => (p.eloPick == null ? null : p.eloPick >= 0.6 ? '1 >= 0.60' : p.eloPick <= 0.4 ? '3 <= 0.40' : '2 0.40-0.60')],
  ['market move before 14:00', (p) => (p.move == null ? null : p.move >= 0.02 ? '1 toward pick' : p.move <= -0.02 ? '3 against pick' : '2 flat')],
  ['AI confidence label', (p) => p.conf],
  ['home / away pick', (p) => (p.home ? 'home' : 'away')],
  ['league', (p) => (p.excluded ? 'excluded from list' : p.big5 ? 'big five' : 'other')],
  ['data gaps', (p) => (p.gaps === 0 ? '0' : p.gaps <= 3 ? '1-3' : '4+')],
  ['price', (p) => (p.odds == null ? null : p.odds < 1.85 ? '< 1.85' : p.odds <= 2.0 ? '1.85-2.00' : '> 2.00')],
  ['form ahead & xG not ahead', (p) => (p.form5 == null || p.xg10 == null ? null : p.form5 > 0 && p.xg10 < 0.3 ? 'form ahead, xG not' : p.form5 <= 0 && p.xg10 >= -0.3 ? 'form not ahead, xG ok' : 'other')],
];

console.log(`pool ${picks.length} settled AH picks · era A ${picks.filter((p) => p.era === 'A').length} · era B ${picks.filter((p) => p.era === 'B').length} · days ${new Set(picks.map((p) => p.day)).size}`);
console.log('cell = n · hit · edge pts vs market · units/pick · CLV');
const all = stat(picks);
console.log(`ALL: ${cell(all)} | A ${cell(stat(picks.filter((p) => p.era === 'A')))} | B ${cell(stat(picks.filter((p) => p.era === 'B')))}`);
for (const [name, fn] of FACTS) {
  console.log(`\n### ${name}\n| bucket | all | era A | era B | lead? |\n|---|---|---|---|---|`);
  const g = new Map<string, Pk[]>(); for (const p of picks) { const k = fn(p); if (k == null) continue; if (!g.has(k)) g.set(k, []); g.get(k)!.push(p); }
  for (const k of [...g.keys()].sort()) {
    const xs = g.get(k)!, a = stat(xs.filter((p) => p.era === 'A')), b = stat(xs.filter((p) => p.era === 'B'));
    const ok = a.n >= 25 && b.n >= 25 && Math.sign(a.edge) === Math.sign(b.edge) && Math.sign(a.u) === Math.sign(b.u) ? (a.edge > 0 ? 'GOOD both' : 'BAD both') : '';
    console.log(`| ${k} | ${cell(stat(xs))} | ${cell(a)} | ${cell(b)} | ${ok} |`);
  }
}
if (process.argv.includes('--dump')) { const fs = await import('node:fs'); fs.writeFileSync('reports/featured-criteria-picks.json', JSON.stringify(picks)); }
await db.close();
