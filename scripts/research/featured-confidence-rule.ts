/**
 * Research, READ-ONLY ($0: no AI call, no API call, no write): would the คู่น่าจับตา list (featured-ai-v5, ADR 0028)
 * be better or worse if its confidence gate changed? Asked by the owner on 2026-12-02 after Liverpool vs Sunderland
 * (votes LOW, MEDIUM, MEDIUM, stored LEAN) and Newcastle vs Man Utd (LOW, LOW, MEDIUM) were left out.
 *
 *   npx tsx scripts/research/featured-confidence-rule.ts
 *
 * Picks: settled DAILY hybrid-ai-v1 SIGNAL picks with three votes (prompt v1.6 on), joined to their hybrid_decisions
 * row as featuredDayMatches does. Metrics as scripts/research/hybrid-v211-review.ts: fair hit (push out, half as half),
 * market = mean no-vig probability of the pick, units at odds_at_publish, CLV as stored, 95% intervals clustered by
 * pick day. "Stored" confidence = the first answer on the majority side (ADR 0018); "majority" confidence = MEDIUM
 * when at least two of the answers on the decision's side said MEDIUM.
 *
 * Part C replays the list itself: for every pick day, reserveFeatured with FEATURED_AI_V5 over that day's settled picks,
 * once per gate. It is the v5 rule applied to every day, not the list that was published on the day.
 */
import { clusteredMean, clusterSums, FEATURED_AI_V5, reserveFeatured, unitsFor, type FeaturedCandidate, type Outcome } from '@fp/analysis';
import { createPgDb } from '@fp/database';
import { loadDotEnvFile, loadEnv, NATIONAL_TEAM_COMPETITIONS, pickDay } from '@fp/shared';

loadDotEnvFile();
const db = createPgDb(loadEnv().DATABASE_URL!, { max: 2 });
const SETTLED = ['WIN', 'HALF_WIN', 'PUSH', 'HALF_LOSS', 'LOSS'];

const { rows } = await db.query<Record<string, any>>(
  `select p.id, p.fixture_id, f.league_id, p.market, p.selection, p.line::float8 line, p.odds_at_publish::float8 odds, p.status,
          p.clv::float8 clv, p.market_probability::float8 mp, p.signal_strength conf, p.prompt_version, f.kickoff_at, h.decided_at, h.side,
          coalesce(jsonb_array_length(h.input->'data_quality'->'missing'), 0) gaps,
          (select count(*) from jsonb_array_elements(h.votes) v where v->>'side' = h.side)::int agree,
          (select count(*) from jsonb_array_elements(h.votes) v where v->>'side' = h.side and v->>'confidence' in ('MEDIUM', 'HIGH'))::int med
     from analysis_predictions p
     join fixtures f on f.id = p.fixture_id
     join lateral (
       select * from hybrid_decisions where fixture_id = p.fixture_id and publish_round = p.publish_round and engine_version = p.decision_rule_version
          and status = 'OK' and decided_at <= p.published_at order by decided_at desc, id desc limit 1
     ) h on true
    where p.publish_round = 'DAILY' and p.decision_rule_version = 'hybrid-ai-v1' and p.kind = 'SIGNAL' and p.status = any($1::text[])
      and h.votes is not null`,
  [SETTLED],
);

type P = Record<string, any> & { day: string; national: boolean; stored: 'MEDIUM' | 'LEAN'; majority: 'MEDIUM' | 'LEAN' };
const picks: P[] = rows.map((r) => ({
  ...r,
  day: pickDay(new Date(r.decided_at)).date,
  national: NATIONAL_TEAM_COMPETITIONS.includes(Number(r.league_id)),
  stored: r.conf === 'MEDIUM' || r.conf === 'STRONG' ? 'MEDIUM' : 'LEAN',
  majority: r.med >= 2 ? 'MEDIUM' : 'LEAN',
}));

const f3 = (x: number | null, d = 3) => (x == null || Number.isNaN(x) ? '-' : (x >= 0 ? '+' : '') + x.toFixed(d));
const pc = (x: number | null) => (x == null ? '-' : `${(x * 100).toFixed(1)}%`);
function line(label: string, xs: P[]) {
  if (!xs.length) return console.log(`| ${label} | 0 | | | | | | |`);
  let pts = 0, w = 0, mp = 0, W = 0, L = 0, Pu = 0;
  for (const r of xs) {
    if (r.status === 'PUSH') { Pu++; continue; }
    const wt = r.status === 'HALF_WIN' || r.status === 'HALF_LOSS' ? 0.5 : 1;
    w += wt;
    mp += (r.mp ?? 0.5) * wt;
    if (r.status === 'WIN' || r.status === 'HALF_WIN') { pts += wt; W++; } else L++;
  }
  const u = clusteredMean(clusterSums(xs.filter((r) => r.odds != null).map((r) => ({ cluster: r.day, value: unitsFor(r.status as Outcome, r.odds) }))));
  const c = clusteredMean(clusterSums(xs.filter((r) => r.clv != null).map((r) => ({ cluster: r.day, value: r.clv }))));
  const days = new Set(xs.map((r) => r.day)).size;
  console.log(`| ${label} | ${xs.length} | ${days} | ${W}-${L}-${Pu} | ${pc(w ? pts / w : null)} | ${pc(w ? mp / w : null)} | ${f3(u.mean)} [${f3(u.lo)}, ${f3(u.hi)}] | ${f3(c.mean, 4)} [${f3(c.lo, 4)}, ${f3(c.hi, 4)}] |`);
}
function table(title: string, xs: P[], groups: Array<[string, (p: P) => boolean]>) {
  console.log(`\n### ${title}\n\n| group | n | days | W-L-P | fair hit | market | units/pick [95% CI] | CLV [95% CI] |\n|---|---|---|---|---|---|---|---|`);
  for (const [l, f] of groups) line(l, xs.filter(f));
}

const clubs = picks.filter((p) => !p.national);
const v211 = clubs.filter((p) => p.prompt_version === 'hybrid-ai-v2.1.1');
console.log(`settled 3-vote picks: ${picks.length} (clubs ${clubs.length}, of which v2.1.1 ${v211.length}); days ${new Set(picks.map((p) => p.day)).size}`);
console.log(`pick days: ${[...new Set(picks.map((p) => p.day))].sort().at(0)} .. ${[...new Set(picks.map((p) => p.day))].sort().at(-1)}`);

for (const [name, xs] of [['clubs, prompt v1.6-v2.1.1', clubs], ['clubs, prompt v2.1.1 only', v211]] as const) {
  table(`A. ${name}: stored confidence x agreement`, xs, [
    ['all', () => true],
    ['stored MEDIUM (today\'s gate)', (p) => p.stored === 'MEDIUM'],
    ['stored LEAN (left out)', (p) => p.stored === 'LEAN'],
    ['3 of 3', (p) => p.agree === 3],
    ['2 of 3', (p) => p.agree === 2],
    ['MEDIUM, 3 of 3', (p) => p.stored === 'MEDIUM' && p.agree === 3],
    ['MEDIUM, 2 of 3', (p) => p.stored === 'MEDIUM' && p.agree === 2],
    ['LEAN, 3 of 3', (p) => p.stored === 'LEAN' && p.agree === 3],
    ['LEAN, 2 of 3', (p) => p.stored === 'LEAN' && p.agree === 2],
  ]);
  table(`B. ${name}: majority confidence (MEDIUM answers on the decision's side)`, xs, [
    ['0 MEDIUM', (p) => p.med === 0],
    ['1 MEDIUM', (p) => p.med === 1],
    ['2 MEDIUM', (p) => p.med === 2],
    ['3 MEDIUM', (p) => p.med === 3],
    ['stored LEAN but majority MEDIUM (the Liverpool case)', (p) => p.stored === 'LEAN' && p.majority === 'MEDIUM'],
    ['stored MEDIUM but majority LEAN', (p) => p.stored === 'MEDIUM' && p.majority === 'LEAN'],
  ]);
}

// ---------------------------------------------------------------- C. the list itself, replayed per gate
type Gate = { label: string; conf: (p: P) => 'MEDIUM' | 'LOW' };
const gates: Gate[] = [
  { label: 'G0 today: stored MEDIUM+', conf: (p) => (p.stored === 'MEDIUM' ? 'MEDIUM' : 'LOW') },
  { label: 'G1 majority MEDIUM (2+ of 3 answers)', conf: (p) => (p.majority === 'MEDIUM' ? 'MEDIUM' : 'LOW') },
  { label: 'G2 stored MEDIUM+ or LEAN 3/3', conf: (p) => (p.stored === 'MEDIUM' || p.agree === 3 ? 'MEDIUM' : 'LOW') },
  { label: 'G3 no confidence gate (every pick)', conf: () => 'MEDIUM' },
];
const byDay = new Map<string, P[]>();
for (const p of picks) byDay.set(p.day, [...(byDay.get(p.day) ?? []), p]);
const listed = new Map<string, Set<number>>();
for (const g of gates) {
  const ids = new Set<number>();
  for (const xs of byDay.values()) {
    const cands: FeaturedCandidate[] = xs.map((p) => ({
      predictionId: Number(p.id), fixtureId: Number(p.fixture_id), leagueId: Number(p.league_id), kickoffAt: new Date(p.kickoff_at),
      supportScore: null, distribution: null, gateEnabled: true, market: p.market, marketProbability: p.mp, engine: 'hybrid-ai-v1',
      aiConfidence: g.conf(p), dataGaps: p.gaps, voteAgree: p.agree,
    }));
    for (const c of reserveFeatured(cands, [], FEATURED_AI_V5)) ids.add(c.predictionId);
  }
  listed.set(g.label, ids);
}
const inList = (g: string) => (p: P) => listed.get(g)!.has(Number(p.id));
table('C. the five-a-day list, featured-ai-v5 rule replayed on every pick day (all scopes)', picks, gates.map((g) => [g.label, inList(g.label)] as [string, (p: P) => boolean]));
const g0 = listed.get(gates[0]!.label)!;
table('C2. what each gate changes against today (picks that come in / go out)', picks, gates.slice(1).flatMap((g) => [
  [`${g.label.split(' ')[0]} in`, (p: P) => listed.get(g.label)!.has(Number(p.id)) && !g0.has(Number(p.id))],
  [`${g.label.split(' ')[0]} out`, (p: P) => !listed.get(g.label)!.has(Number(p.id)) && g0.has(Number(p.id))],
] as Array<[string, (p: P) => boolean]>));
const fullDays = [...byDay.values()].filter((xs) => reserveFeatured(xs.map((p) => ({ predictionId: Number(p.id), fixtureId: Number(p.fixture_id), leagueId: Number(p.league_id), kickoffAt: new Date(p.kickoff_at), supportScore: null, distribution: null, gateEnabled: true, market: p.market, marketProbability: p.mp, engine: 'hybrid-ai-v1', aiConfidence: gates[0]!.conf(p), dataGaps: p.gaps, voteAgree: p.agree })), [], FEATURED_AI_V5).length < 5).length;
console.log(`\npick days where today's gate cannot fill five slots: ${fullDays} of ${byDay.size}`);

process.exit(0);
