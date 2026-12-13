/**
 * Research, READ-ONLY ($0): day-by-day lists of 4 built by candidate selection rules, scored on the settled picks dumped by
 *   npx tsx scripts/research/featured-criteria-sweep.ts --dump      (reports/featured-criteria-picks.json)
 *   npx tsx scripts/research/featured-criteria-backtest.ts
 *
 * v8 uses the production reserveFeatured(FEATURED_AI_V8). The other rules were written after reading the sweep, so era B is not
 * a clean out-of-sample test; units are flat 1 at the published price, CI clustered by pick day.
 */
import fs from 'node:fs';
import { clusteredMean, clusterSums, FEATURED_AI_V8, isFeaturedEligible, majorityConfidence, reserveFeatured, type FeaturedCandidate } from '@fp/analysis';

const picks: Record<string, any>[] = JSON.parse(fs.readFileSync('reports/featured-criteria-picks.json', 'utf8'));
const BIG5 = [39, 140, 78, 135, 61];
const conf = (s: string) => (s === 'STRONG' ? 'HIGH' : s === 'MEDIUM' ? 'MEDIUM' : 'LOW') as 'HIGH' | 'MEDIUM' | 'LOW';
const cand = (r: Record<string, any>): FeaturedCandidate & { r: any } => ({
  predictionId: Number(r.id), fixtureId: Number(r.fixture_id), leagueId: Number(r.league_id), kickoffAt: new Date(r.kickoff_at),
  supportScore: null, distribution: null, gateEnabled: true, market: 'ASIAN_HANDICAP', marketProbability: r.mp, engine: 'hybrid-ai-v1',
  aiConfidence: conf(r.conf), voteConfidence: majorityConfidence({ high: Number(r.vh), mediumOrHigh: Number(r.vm) }),
  dataGaps: Number(r.gaps), voteAgree: Number(r.agree ?? 3), line: r.line, formGap5: r.form5, r,
});

// "looks stronger on paper" flags, each known at 14:00
const strong = (r: any) => [r.form5 != null && r.form5 > 0.6, r.xg10 != null && r.xg10 >= 0.3, r.rank != null && r.rank >= 5, r.eloPick != null && r.eloPick >= 0.6].filter(Boolean).length;
const trap = (r: any) => (r.line <= -0.75 && Number(r.agree) >= 3) || (r.move != null && r.move >= 0.02);
const tie = (a: any, b: any) => Number(BIG5.includes(b.r.league_id)) - Number(BIG5.includes(a.r.league_id)) || a.dataGaps - b.dataGaps || a.kickoffAt.getTime() - b.kickoffAt.getTime() || a.fixtureId - b.fixtureId;

type Sel = (pool: ReturnType<typeof cand>[]) => ReturnType<typeof cand>[];
const RULES: [string, Sel][] = [
  ['all eligible picks (no list)', (p) => p],
  ['v8 production (form tiers)', (p) => reserveFeatured(p, [], FEATURED_AI_V8) as any],
  ['v8 minus traps (fav -0.75+ 3/3, market moved to pick)', (p) => reserveFeatured(p.filter((c) => !trap(c.r)), [], FEATURED_AI_V8) as any],
  ['big five first only (reader interest)', (p) => [...p].sort(tie).slice(0, 4)],
  ['paper-underdog: fewest strong flags, no traps', (p) => p.filter((c) => !trap(c.r)).sort((a, b) => strong(a.r) - strong(b.r) || tie(a, b)).slice(0, 4)],
  ['paper-underdog, max 1 strong flag (may list < 4)', (p) => p.filter((c) => !trap(c.r) && strong(c.r) <= 1).sort((a, b) => strong(a.r) - strong(b.r) || tie(a, b)).slice(0, 4)],
  ['paper-underdog + line >= -0.5', (p) => p.filter((c) => !trap(c.r) && c.line! >= -0.5).sort((a, b) => strong(a.r) - strong(b.r) || tie(a, b)).slice(0, 4)],
];

const byDay = new Map<string, ReturnType<typeof cand>[]>();
for (const r of picks) { const c = cand(r); if (!isFeaturedEligible(c, FEATURED_AI_V8)) continue; if (!byDay.has(r.day)) byDay.set(r.day, []); byDay.get(r.day)!.push(c); }
const days = [...byDay.keys()].sort();
const pc = (v: number) => (100 * v).toFixed(0) + '%';
console.log(`${days.length} pick days (${days[0]} → ${days.at(-1)}), eligible picks ${[...byDay.values()].flat().length}`);
console.log('| rule | era | picks/day | days < 4 | W-L-P | hit | edge vs mkt | units/pick [95% CI] | CLV |\n|---|---|---|---|---|---|---|---|---|');
for (const [name, sel] of RULES) for (const era of ['A', 'B', 'all']) {
  const ds = days.filter((d) => era === 'all' || byDay.get(d)![0]!.r.era === era);
  const listed = ds.flatMap((d) => sel(byDay.get(d)!).map((c) => ({ d, r: c.r })));
  let W = 0, L = 0, P = 0, mp = 0, nm = 0; for (const { r } of listed) { if (r.status === 'PUSH') { P++; continue; } const k = r.status.startsWith('HALF') ? 0.5 : 1; if (r.status.includes('WIN')) W += k; else L += k; P += 1 - k; if (r.mp != null) { mp += r.mp * k; nm += k; } }
  const u = clusteredMean(clusterSums(listed.filter((x) => x.r.units != null).map((x) => ({ cluster: x.d, value: x.r.units }))));
  const cx = listed.filter((x) => x.r.clv != null), clv = cx.reduce((a, x) => a + x.r.clv, 0) / (cx.length || 1);
  const short = ds.filter((d) => sel(byDay.get(d)!).length < 4).length;
  const f2 = (v: number | null) => (v == null ? '-' : (v >= 0 ? '+' : '') + v.toFixed(2));
  console.log(`| ${era === 'A' ? name : ''} | ${era} | ${(listed.length / (ds.length || 1)).toFixed(1)} | ${short} | ${W}-${L}-${P} | ${pc(W / (W + L))} | ${((W / (W + L) - mp / (nm || 1)) * 100).toFixed(1)} | ${f2(u.mean)} [${f2(u.lo)}, ${f2(u.hi)}] | ${(clv * 100).toFixed(1)}% |`);
}
