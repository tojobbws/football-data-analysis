/**
 * Does the majority of three answers beat asking once? READ-ONLY.
 *
 * Every finished DAILY hybrid decision that stored its three answers (hybrid_decisions.votes, since v1.6) is replayed:
 * each answer's side (FAVORITE / UNDERDOG / OVER / UNDER / NO_PICK) is mapped to the option the AI was shown (line and
 * median odds from the stored input.market.*.options) and settled on the 90-minute score with the project's own
 * settle(). Compared on the same fixtures:
 *   majority   the side at least two valid answers gave (what is published)
 *   single k   answer k alone (k = 1, 2, 3), "ask once"
 *   single any the three answers pooled (every answer is one "ask once" sample)
 * Hit = WIN 1, HALF_WIN 0.75, HALF_LOSS 0.25, LOSS 0 (pushes out); ROI = profit per pick at the option's median odds
 * (WIN o-1, HALF_WIN (o-1)/2, HALF_LOSS -0.5, LOSS -1, PUSH 0). Wilson 95% interval on the hit rate.
 *
 *   npx tsx scripts/research/hybrid-vote-vs-single.ts [--version hybrid-ai-v2.1.1]
 */
import { parseArgs } from 'node:util';
import { majorityVote } from '@fp/ai';
import { settle, type Outcome } from '@fp/analysis';
import { createPgDb } from '@fp/database';
import { loadDotEnvFile, loadEnv } from '@fp/shared';

const { values } = parseArgs({ options: { version: { type: 'string' } } });
loadDotEnvFile();
const db = createPgDb(loadEnv().DATABASE_URL!, { max: 1 });

const { rows } = await db.query<Record<string, any>>(
  `select d.fixture_id, d.prompt_version, d.votes, d.input->'match'->>'home' home, d.input->'market'->'asian_handicap'->'options' ah, d.input->'market'->'over_under'->'options' ou,
          f.ft_home, f.ft_away
     from (select distinct on (fixture_id) * from hybrid_decisions where publish_round = 'DAILY' and status = 'OK' and votes is not null order by fixture_id, decided_at desc, id desc) d
     join fixtures f on f.id = d.fixture_id
    where f.status_short in ('FT','AET','PEN') and f.ft_home is not null and f.ft_away is not null
      and ($1::text is null or d.prompt_version = $1)`,
  [values.version ?? null],
);

type Res = { outcome: Outcome; odds: number };
const settleSide = (r: Record<string, any>, side: string): Res | null => {
  const opts: any[] = [...(r.ah ?? []), ...(r.ou ?? [])];
  const o = opts.find((x) => x.option === side);
  if (!o || o.line == null || o.odds_median == null) return null;
  const home = Number(r.ft_home);
  const away = Number(r.ft_away);
  const outcome =
    side === 'OVER' || side === 'UNDER'
      ? settle({ market: 'OVER_UNDER', selection: side, line: Number(o.line) }, home, away)
      : settle({ market: 'ASIAN_HANDICAP', selection: o.team_or_total === r.home ? 'HOME' : 'AWAY', line: Number(o.line) }, home, away);
  return { outcome, odds: Number(o.odds_median) };
};

const credit = (o: Outcome) => (o === 'WIN' ? 1 : o === 'HALF_WIN' ? 0.75 : o === 'HALF_LOSS' ? 0.25 : o === 'LOSS' ? 0 : null);
const profit = (x: Res) => (x.outcome === 'WIN' ? x.odds - 1 : x.outcome === 'HALF_WIN' ? (x.odds - 1) / 2 : x.outcome === 'HALF_LOSS' ? -0.5 : x.outcome === 'LOSS' ? -1 : 0);
const wilson = (k: number, n: number): [number, number] => {
  const z = 1.96, p = k / n, d = 1 + (z * z) / n, c = p + (z * z) / (2 * n), m = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [(c - m) / d, (c + m) / d];
};
const pct = (x: number) => (100 * x).toFixed(1) + '%';

function summarise(name: string, picks: Res[], fixtures: number) {
  const dec = picks.filter((p) => credit(p.outcome) !== null);
  const pts = dec.reduce((s, p) => s + credit(p.outcome)!, 0);
  const [lo, hi] = wilson(pts, dec.length);
  const roi = picks.reduce((s, p) => s + profit(p), 0) / picks.length;
  return { strategy: name, fixtures, picks: picks.length, pick_share: pct(picks.length / fixtures), hit: pct(pts / dec.length), ci95: `${pct(lo)}–${pct(hi)}`, roi_per_pick: roi.toFixed(3) };
}

const strategies: Record<string, Res[]> = { majority: [], 'single 1': [], 'single 2': [], 'single 3': [], 'single any (pooled)': [] };
let fixtures = 0;
let skipped = 0;
for (const r of rows) {
  const votes: Array<{ side: string | null; status: string }> = r.votes;
  const sides = votes.map((v) => (v.status === 'OK' ? v.side : null));
  const maj = majorityVote(sides);
  fixtures++;
  if (maj && maj.side !== 'NO_PICK') {
    const s = settleSide(r, maj.side);
    if (s) strategies.majority!.push(s);
    else skipped++;
  }
  sides.forEach((side, i) => {
    if (!side || side === 'NO_PICK') return;
    const s = settleSide(r, side);
    if (!s) {
      skipped++;
      return;
    }
    strategies[`single ${i + 1}`]!.push(s);
    strategies['single any (pooled)']!.push(s);
  });
}
console.log(`finished DAILY decisions with 3 stored answers: ${fixtures}${values.version ? ` (${values.version})` : ''} · answers whose option could not be found/settled: ${skipped}`);
console.table(Object.entries(strategies).map(([k, v]) => summarise(k, v, k.startsWith('single any') ? fixtures * 3 : fixtures)));

// the same fixtures only: where the majority picked, what did single 1 do on those same fixtures?
let both = { maj: [] as Res[], one: [] as Res[] };
for (const r of rows) {
  const votes: Array<{ side: string | null; status: string }> = r.votes;
  const sides = votes.map((v) => (v.status === 'OK' ? v.side : null));
  const maj = majorityVote(sides);
  const first = sides[0];
  if (maj && maj.side !== 'NO_PICK' && first && first !== 'NO_PICK') {
    const a = settleSide(r, maj.side);
    const b = settleSide(r, first);
    if (a && b) {
      both.maj.push(a);
      both.one.push(b);
    }
  }
}
console.log(`\nfixtures where the majority AND answer 1 both picked a side: ${both.maj.length}`);
console.table([summarise('majority', both.maj, both.maj.length), summarise('answer 1 alone', both.one, both.one.length)]);
const differ = rows.filter((r) => {
  const sides = (r.votes as any[]).map((v) => (v.status === 'OK' ? v.side : null));
  const maj = majorityVote(sides);
  return maj && maj.side !== 'NO_PICK' && sides[0] && sides[0] !== 'NO_PICK' && sides[0] !== maj.side;
}).length;
console.log(`of those fixtures, answer 1 chose a different side than the majority in ${differ} of ${rows.length} decisions`);
await db.close();
