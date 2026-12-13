/**
 * READ-ONLY ($0): the featured-ai-v9 list (ADR 0034) the production code would choose for past pick days, next to ai-v8's
 * stored list, through the same repository query and candidate mapping the job uses (no kick-off filter: the days are over).
 *
 *   npx tsx scripts/research/featured-v9-dry-check.ts 2026-12-10 [2026-12-11 ...]
 */
import { FEATURED_AI_V8, FEATURED_AI_V9, isTrap, majorityConfidence, paperStrength, reserveFeatured, type FeaturedCandidate } from '@fp/analysis';
import { createPgDb, Repository } from '@fp/database';
import { loadDotEnvFile, loadEnv } from '@fp/shared';
import { formGap5, paperInputs } from '../../workers/analysis/src/featured-once-job.js';

loadDotEnvFile();
const env = loadEnv();
const db = createPgDb(env.DATABASE_URL!, { max: 2 });
await db.query('set session characteristics as transaction read only');
const repo = new Repository(db);
const conf = (s: string | null) => (s === 'STRONG' ? 'HIGH' : s === 'MEDIUM' ? 'MEDIUM' : s === 'LEAN' ? 'LOW' : null);
for (const day of process.argv.slice(2)) {
  const from = new Date(`${day}T14:00:00+07:00`), to = new Date(from.getTime() + 86_400_000);
  const ms = await repo.featuredDayMatches(env.TRACKED_LEAGUES, from.toISOString(), to.toISOString());
  const cs: (FeaturedCandidate & { m: (typeof ms)[number] })[] = ms
    .filter((m) => m.predictionId != null && m.kind === 'SIGNAL')
    .map((m) => ({ predictionId: m.predictionId!, fixtureId: m.fixtureId, leagueId: m.leagueId, kickoffAt: m.kickoffAt, supportScore: null, distribution: null, gateEnabled: true, market: m.market ?? undefined, marketProbability: m.marketProbability, engine: m.engine, aiConfidence: conf(m.signalStrength), voteConfidence: majorityConfidence(m.voteConfidence), dataGaps: m.dataGaps ?? 0, voteAgree: m.voteAgree, line: m.line, formGap5: formGap5(m), ...paperInputs(m), m }));
  const names = new Map((await db.query<{ id: number; n: string }>(`select f.id, th.name || ' v ' || ta.name n from fixtures f join teams th on th.id = f.home_team_id join teams ta on ta.id = f.away_team_id where f.id = any($1::int[])`, [cs.map((c) => c.fixtureId)])).rows.map((r) => [Number(r.id), r.n]));
  const stored = (await db.query<{ fixture_id: number; status: string }>(`select fs.fixture_id, p.status from featured_selections fs join analysis_predictions p on p.id = fs.prediction_id where fs.version = 'featured-ai-v8' and fs.football_date = $1 and fs.phase = 'CONFIRMED' order by fs.rank`, [day])).rows;
  const status = new Map((await db.query<{ id: number; status: string }>(`select id, status from analysis_predictions where id = any($1::int[])`, [cs.map((c) => c.predictionId)])).rows.map((r) => [Number(r.id), r.status]));
  const show = (c: FeaturedCandidate) => `${names.get(c.fixtureId)} ${c.line ?? ''} [flags ${paperStrength(c)}${isTrap(c) ? ', TRAP' : ''}] ${status.get(c.predictionId)}`;
  console.log(`\n## ${day}: ${cs.length} picks, ${cs.filter(isTrap).length} traps`);
  console.log('v8 replay :', reserveFeatured(cs, [], FEATURED_AI_V8).map(show).join(' | '));
  console.log('v8 stored :', stored.map((r) => `${names.get(Number(r.fixture_id)) ?? r.fixture_id} ${r.status}`).join(' | ') || '-');
  console.log('v9        :', reserveFeatured(cs, [], FEATURED_AI_V9).map(show).join(' | '));
}
await db.close();
