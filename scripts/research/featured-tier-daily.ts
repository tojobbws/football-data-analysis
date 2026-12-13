/**
 * Research, READ-ONLY ($0): day-by-day results of every featured-ai-v8 candidate (ADR 0032) by form tier, next to the list itself.
 *
 *   npx tsx scripts/research/featured-tier-daily.ts [from=YYYY-MM-DD]
 *
 * Candidates and tiers come from the production code (isFeaturedEligible, formTier, reserveFeatured with FEATURED_AI_V8), the
 * same filter as featured-v8-tiers.ts. Units are flat 1 at the published price (unitsFor). Tier 1 = against the last-5 form,
 * tier 2 = not tier 1 and line outside the -1.0..-0.5 favourite zone, tier 3 = the rest.
 */
import { FEATURED_AI_V8, formTier, isFeaturedEligible, majorityConfidence, pointsPerGame, reserveFeatured, unitsFor, type FeaturedCandidate, type Outcome } from '@fp/analysis';
import { createPgDb } from '@fp/database';
import { loadDotEnvFile, loadEnv, pickDay } from '@fp/shared';

loadDotEnvFile();
const from = process.argv[2] ?? '2026-12-04';
const db = createPgDb(loadEnv().DATABASE_URL!, { max: 2 });
await db.query('set session characteristics as transaction read only');

const { rows } = await db.query<Record<string, any>>(
  `select p.id, p.fixture_id, f.league_id, f.kickoff_at, p.market, p.selection, p.line::float8 line, p.status, p.market_probability::float8 mp,
          p.odds_at_publish::float8 odds, p.signal_strength, p.decision_rule_version engine, h.decided_at,
          coalesce(jsonb_array_length(h.input->'data_quality'->'missing'), 0) gaps,
          h.input->'home_team'->'last_5' h5, h.input->'away_team'->'last_5' a5,
          (select count(*) from jsonb_array_elements(h.votes) v where v->>'side' = h.side) agree,
          (select count(*) from jsonb_array_elements(h.votes) v where v->>'side' = h.side and v->>'confidence' = 'HIGH') vh,
          (select count(*) from jsonb_array_elements(h.votes) v where v->>'side' = h.side and v->>'confidence' in ('MEDIUM','HIGH')) vm
     from analysis_predictions p join fixtures f on f.id = p.fixture_id
     join lateral (select * from hybrid_decisions where fixture_id = p.fixture_id and publish_round = p.publish_round and engine_version = p.decision_rule_version
                     and status = 'OK' and decided_at <= p.published_at order by decided_at desc, id desc limit 1) h on true
    where p.publish_round = 'DAILY' and p.decision_rule_version = 'hybrid-ai-v1' and p.kind = 'SIGNAL' and p.market = 'ASIAN_HANDICAP'
      and p.status <> 'VOID' and abs(extract(epoch from (p.kickoff_at - f.kickoff_at))) <= 12 * 3600
      and p.published_at >= $1::date - interval '2 day'`,
  [from],
);

const conf = (s: string) => (s === 'STRONG' ? 'HIGH' : s === 'MEDIUM' ? 'MEDIUM' : 'LOW') as 'HIGH' | 'MEDIUM' | 'LOW';
type Row = FeaturedCandidate & { status: string; odds: number | null };
const byDay = new Map<string, Row[]>();
for (const r of rows) {
  const home = r.selection === 'HOME';
  const us = pointsPerGame(home ? r.h5 : r.a5), them = pointsPerGame(home ? r.a5 : r.h5);
  const c: Row = {
    predictionId: Number(r.id), fixtureId: Number(r.fixture_id), leagueId: Number(r.league_id), kickoffAt: new Date(r.kickoff_at),
    supportScore: null, distribution: null, gateEnabled: true, market: r.market, marketProbability: r.mp, engine: r.engine,
    aiConfidence: conf(r.signal_strength), voteConfidence: majorityConfidence({ high: Number(r.vh), mediumOrHigh: Number(r.vm) }),
    dataGaps: Number(r.gaps), voteAgree: Number(r.agree), line: r.line, formGap5: us == null || them == null ? null : us - them,
    status: r.status, odds: r.odds,
  };
  const d = pickDay(new Date(r.decided_at)).date;
  if (d < from) continue;
  if (!byDay.has(d)) byDay.set(d, []);
  byDay.get(d)!.push(c);
}

type Acc = { w: number; l: number; p: number; pend: number; u: number; n: number };
const acc = (): Acc => ({ w: 0, l: 0, p: 0, pend: 0, u: 0, n: 0 });
const add = (a: Acc, c: Row) => {
  if (c.status === 'PENDING') { a.pend++; return; }
  a.n++;
  if (c.status === 'PUSH') a.p++;
  else if (c.status === 'WIN') a.w++;
  else if (c.status === 'HALF_WIN') { a.w += 0.5; a.p += 0.5; }
  else if (c.status === 'HALF_LOSS') { a.l += 0.5; a.p += 0.5; }
  else a.l++;
  if (c.odds != null) a.u += unitsFor(c.status as Outcome, c.odds);
};
const fmt = (a: Acc) => {
  if (!a.n) return a.pend ? `รอผล ${a.pend}` : '–';
  const hit = a.w + a.l ? Math.round((100 * a.w) / (a.w + a.l)) : 0;
  return `${a.w}-${a.l}${a.p ? `-${a.p}` : ''} (${hit}%) ${a.u >= 0 ? '+' : ''}${a.u.toFixed(2)}u${a.pend ? ` ·รอ ${a.pend}` : ''}`;
};

const tot = { t: [acc(), acc(), acc()], list: acc() };
console.log('| pick day | Tier 1 สวนฟอร์ม | Tier 2 | Tier 3 โซนทีมต่อ | รายการ v8 (4 คู่) | รายการมาจาก T1/T2/T3 |');
console.log('|---|---|---|---|---|---|');
for (const d of [...byDay.keys()].sort()) {
  const pool = byDay.get(d)!.filter((c) => isFeaturedEligible(c, FEATURED_AI_V8));
  const list = reserveFeatured(pool, [], FEATURED_AI_V8) as Row[];
  const t = [acc(), acc(), acc()], l = acc();
  for (const c of pool) { add(t[formTier(c) - 1]!, c); add(tot.t[formTier(c) - 1]!, c); }
  for (const c of list) { add(l, c); add(tot.list, c); }
  const src = [1, 2, 3].map((k) => list.filter((c) => formTier(c) === k).length).join('/');
  console.log(`| ${d} | ${t.map(fmt).join(' | ')} | ${fmt(l)} | ${src} |`);
}
console.log(`| **รวม** | ${tot.t.map(fmt).join(' | ')} | ${fmt(tot.list)} | |`);
console.log('\nW-L-P: half results count 0.5 win/loss + 0.5 push; u = flat 1 unit at the published price.');
await db.close();
