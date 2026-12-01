import { runJob, trackedLeagueSeasons, type JobContext } from '@fp/database';
import {
  MAX_FIXTURE_IDS_PER_CALL,
  toApiPredictionRow,
  toInjuryRow,
  toLeagueRow,
  toLeagueSeasonRows,
  standingGroupNames,
  standingTeamsWithoutId,
  toPlayerRows,
  toStandingRows,
  toTeamRow,
  toVenueRow,
} from '@fp/football';
import { addDays, addHours, chunk, CROSS_LEAGUE_CUPS, NATIONAL_TEAM_COMPETITIONS, toDateString } from '@fp/shared';
import { persistFixtures } from './persist.js';

/** Leagues + seasons (+ coverage flags: tells us if xG/odds/predictions exist for a league). */
export function syncLeagues(ctx: JobContext) {
  return runJob(ctx, 'leagues', { leagues: ctx.env.TRACKED_LEAGUES }, async () => {
    let n = 0;
    for (const id of ctx.env.TRACKED_LEAGUES) {
      const res = await ctx.api.leagues({ id });
      const item = res.data[0];
      if (!item) {
        ctx.log.warn('league not found', { id });
        continue;
      }
      n += await ctx.repo.upsertLeagues([toLeagueRow(item, true)]);
      n += await ctx.repo.upsertLeagueSeasons(toLeagueSeasonRows(item));
    }
    return n;
  });
}

export function syncTeams(ctx: JobContext) {
  return runJob(ctx, 'teams', { leagues: ctx.env.TRACKED_LEAGUES }, async () => {
    let n = 0;
    for (const { league, season } of await trackedLeagueSeasons(ctx)) {
      const { data } = await ctx.api.teams({ league, season });
      n += await ctx.repo.upsertVenues(data.map(toVenueRow).filter((v): v is Record<string, unknown> => v !== null));
      n += await ctx.repo.upsertTeams(data.map(toTeamRow));
      n += await ctx.repo.upsertTeamSeasons(data.map((t) => ({ team_id: t.team.id, league_id: league, season })));
    }
    return n;
  });
}

/** Whole season (1 request per league) or a date window. Each league's current season unless `season` is given. */
export function syncFixtures(ctx: JobContext, opts: { from?: string; to?: string; season?: number } = {}) {
  const leagues = ctx.env.TRACKED_LEAGUES;
  return runJob(ctx, 'fixtures', { leagues, ...opts }, async () => {
    let n = 0;
    const scopes = opts.season ? leagues.map((league) => ({ league, season: opts.season! })) : await trackedLeagueSeasons(ctx);
    for (const { league, season } of scopes) {
      const { data } = await ctx.api.fixtures({ league, season, from: opts.from, to: opts.to });
      n += await persistFixtures(ctx.repo, data, { withDetails: false });
    }
    return n;
  });
}

/**
 * Support leagues: domestic leagues behind a tracked cross-league cup (CROSS_LEAGUE_CUPS) that are not
 * tracked themselves. Results only (the cross-league model needs scores, nothing else), never shown on the
 * site. `last` N played per league = 1 request each, and works across season boundaries.
 *
 * Also national teams: for each team with a match in a tracked NATIONAL_TEAM_COMPETITIONS within
 * `nationalHours`, its last `nationalLast` results in any competition (1 request per team). 72 h with a
 * daily run means at least one fetch before the 48 h EARLY preview, and about 3 per team per window.
 */
export function syncSupportLeagues(ctx: JobContext, opts: { last?: number; nationalLast?: number; nationalHours?: number; now?: Date } = {}) {
  const tracked = new Set(ctx.env.TRACKED_LEAGUES);
  const leagues = [...new Set(ctx.env.TRACKED_LEAGUES.flatMap((l) => CROSS_LEAGUE_CUPS[l] ?? []))].filter((l) => !tracked.has(l));
  const national = NATIONAL_TEAM_COMPETITIONS.filter((l) => tracked.has(l));
  const last = opts.last ?? 30;
  const nationalLast = opts.nationalLast ?? 5;
  const nationalHours = opts.nationalHours ?? 72;
  return runJob(ctx, 'support', { leagues, last, national, nationalLast, nationalHours }, async () => {
    let n = 0;
    for (const league of leagues) {
      const { data } = await ctx.api.fixtures({ league, last });
      n += await persistFixtures(ctx.repo, data, { withDetails: false });
    }
    if (national.length) {
      const now = opts.now ?? new Date();
      const upcoming = await ctx.repo.fixturesForCandidates(national, now.toISOString(), addHours(now, nationalHours).toISOString());
      for (const team of new Set(upcoming.flatMap((f) => [f.homeTeamId, f.awayTeamId]))) {
        const { data } = await ctx.api.fixtures({ team, last: nationalLast });
        n += await persistFixtures(ctx.repo, data, { withDetails: false });
      }
    }
    return n;
  });
}

/**
 * Support clubs (ADR 0027, issue 06 of .scratch/domestic-cups): for each club with a tracked cup match in the next
 * `hours` whose own league is not tracked (a Segunda RFEF club in the Copa del Rey, a 3. Liga club in the DFB-Pokal):
 * its last `last` matches in any competition (1 request per club), then events, statistics (xG where the API has them)
 * and lineups of those matches (20 per request), and the table of its league. No odds, no injuries, nothing shown on the
 * site. The Hybrid AI reads those matches as the club's recent form, so its input has the data the club's league provides.
 * A club whose league is unknown to us (no league match stored yet) is fetched too. `maxClubs` caps one run's requests.
 */
export function syncSupportTeams(ctx: JobContext, opts: { hours?: number; last?: number; maxClubs?: number; now?: Date } = {}) {
  const tracked = new Set(ctx.env.TRACKED_LEAGUES);
  const cups = ctx.env.TRACKED_LEAGUES.filter((l) => CROSS_LEAGUE_CUPS[l]);
  const hours = opts.hours ?? 48;
  const last = opts.last ?? 10;
  const maxClubs = opts.maxClubs ?? 300;
  return runJob(ctx, 'support-teams', { cups, hours, last, maxClubs }, async () => {
    if (!cups.length) return 0;
    const now = opts.now ?? new Date();
    const ties = await ctx.repo.fixturesForCandidates(cups, now.toISOString(), addHours(now, hours).toISOString());
    const teamIds = [...new Set(ties.flatMap((f) => [f.homeTeamId, f.awayTeamId]))];
    // the leagues a club can belong to: the tracked ones and the lists behind the tracked cups, never a cup itself (its next tie would be every club's newest match)
    const cupIds = new Set(Object.keys(CROSS_LEAGUE_CUPS).map(Number));
    const domestic = [...new Set([...ctx.env.TRACKED_LEAGUES, ...cups.flatMap((c) => CROSS_LEAGUE_CUPS[c] ?? [])])].filter((l) => !cupIds.has(l));
    const own = await ctx.repo.teamDomesticLeagues(teamIds, domestic);
    let clubs = teamIds.filter((t) => {
      const league = own.get(t)?.leagueId;
      return league === undefined || !tracked.has(league);
    });
    if (clubs.length > maxClubs) {
      ctx.log.warn('support-teams: more clubs than the cap, the rest wait for the next run', { clubs: clubs.length, maxClubs });
      clubs = clubs.slice(0, maxClubs);
    }
    let n = 0;
    const finished = new Set<number>();
    for (const team of clubs) {
      const { data } = await ctx.api.fixtures({ team, last });
      n += await persistFixtures(ctx.repo, data, { withDetails: false });
      for (const f of data) if (['FT', 'AET', 'PEN'].includes(f.fixture.status.short)) finished.add(f.fixture.id);
    }
    const missing = await ctx.repo.fixturesMissingDetails([...finished]);
    for (const batch of chunk(missing, MAX_FIXTURE_IDS_PER_CALL)) {
      const { data } = await ctx.api.fixturesByIds(batch);
      n += await persistFixtures(ctx.repo, data, { withDetails: true });
      await ctx.repo.markFixtureDetailsSynced(data.filter((f) => ['FT', 'AET', 'PEN'].includes(f.fixture.status.short)).map((f) => f.fixture.id));
    }
    // the table of each untracked league a club plays in (a club with no stored league has none)
    const leagues = new Map<string, { leagueId: number; season: number }>();
    for (const t of clubs) {
      const l = own.get(t);
      if (l) leagues.set(`${l.leagueId}/${l.season}`, l);
    }
    for (const { leagueId, season } of leagues.values()) n += await syncLeagueStandings(ctx, leagueId, season);
    ctx.log.info('support-teams', { ties: ties.length, clubs: clubs.length, matches: finished.size, detailed: missing.length, tables: leagues.size });
    return n;
  });
}

/** Finished matches: events, statistics (incl. xG), lineups, player stats — 20 fixtures per request. */
export function syncFinishedDetails(ctx: JobContext, opts: { limit?: number; leagues?: number[]; seasons?: number[] } = {}) {
  // optional filters, e.g. backfill history only for some leagues/seasons
  const leagues = opts.leagues?.length ? opts.leagues : ctx.env.TRACKED_LEAGUES;
  return runJob(ctx, 'details', { ...opts, leagues }, async () => {
    const ids = await ctx.repo.fixturesNeedingDetails(leagues, opts.limit ?? 200, opts.seasons);
    let n = 0;
    for (const batch of chunk(ids, MAX_FIXTURE_IDS_PER_CALL)) {
      const { data } = await ctx.api.fixturesByIds(batch);
      n += await persistFixtures(ctx.repo, data, { withDetails: true });
      await ctx.repo.markFixtureDetailsSynced(data.map((f) => f.fixture.id));
    }
    return n;
  });
}

/**
 * Results: refresh fixtures that kicked off but are not final yet (score/status), 20 per request,
 * plus any fixture with a PENDING analysis — the Settlement Engine depends on this.
 * Details come in the same response, so finished matches are marked as detail-synced too.
 */
export function syncResults(ctx: JobContext, opts: { days?: number; now?: Date } = {}) {
  const leagues = ctx.env.TRACKED_LEAGUES;
  return runJob(ctx, 'results', { leagues, ...opts }, async () => {
    const ids = await ctx.repo.fixturesAwaitingResult(leagues, opts.now ?? new Date(), opts.days ?? 14);
    let n = 0;
    for (const batch of chunk(ids, MAX_FIXTURE_IDS_PER_CALL)) {
      const { data } = await ctx.api.fixturesByIds(batch);
      n += await persistFixtures(ctx.repo, data, { withDetails: true });
      await ctx.repo.markFixtureDetailsSynced(data.filter((f) => ['FT', 'AET', 'PEN'].includes(f.fixture.status.short)).map((f) => f.fixture.id));
    }
    return n;
  });
}

/**
 * Live scores: refresh matches in play (or kicking off within a minute), 20 per request, with
 * events/stats/lineups. The DB is checked first: nothing on -> no API request and no sync_runs row.
 */
export async function syncLive(ctx: JobContext, opts: { now?: Date } = {}): Promise<number> {
  const leagues = ctx.env.TRACKED_LEAGUES;
  const ids = await ctx.repo.liveWindowFixtureIds(leagues, opts.now ?? new Date());
  if (!ids.length) return 0;
  return runJob(ctx, 'live', { leagues, fixtures: ids.length }, async () => {
    let n = 0;
    for (const batch of chunk(ids, MAX_FIXTURE_IDS_PER_CALL)) {
      const { data } = await ctx.api.fixturesByIds(batch);
      n += await persistFixtures(ctx.repo, data, { withDetails: true });
      await ctx.repo.markFixtureDetailsSynced(data.filter((f) => ['FT', 'AET', 'PEN'].includes(f.fixture.status.short)).map((f) => f.fixture.id));
    }
    return n;
  });
}

/** Fixtures kicking off soon: refresh status + confirmed lineups (released ~20-40 min before KO). */
export function syncPrematchLineups(ctx: JobContext, opts: { withinMinutes?: number } = {}) {
  const leagues = ctx.env.TRACKED_LEAGUES;
  const minutes = opts.withinMinutes ?? 90;
  return runJob(ctx, 'lineups', { leagues, minutes }, async () => {
    const now = new Date();
    const upcoming = await ctx.repo.upcomingFixtures(leagues, now.toISOString(), addHours(now, minutes / 60).toISOString());
    let n = 0;
    for (const batch of chunk(upcoming.map((f) => f.id), MAX_FIXTURE_IDS_PER_CALL)) {
      const { data } = await ctx.api.fixturesByIds(batch);
      n += await persistFixtures(ctx.repo, data, { withDetails: true });
    }
    return n;
  });
}

export function syncInjuries(ctx: JobContext, opts: { days?: number } = {}) {
  const days = opts.days ?? 3;
  return runJob(ctx, 'injuries', { leagues: ctx.env.TRACKED_LEAGUES, days }, async () => {
    let n = 0;
    for (const { league, season } of await trackedLeagueSeasons(ctx)) {
      for (let d = 0; d <= days; d++) {
        const date = toDateString(addDays(new Date(), d));
        const { data } = await ctx.api.injuries({ league, season, date });
        n += await ctx.repo.upsertInjuries(data.map(toInjuryRow));
      }
    }
    return n;
  });
}

/**
 * API-Football predictions for upcoming fixtures (1 request per fixture).
 * Stored as append-only snapshots; re-collected at most every `minGapHours`.
 */
export function syncApiPredictions(ctx: JobContext, opts: { hours?: number; minGapHours?: number } = {}) {
  const leagues = ctx.env.TRACKED_LEAGUES;
  const hours = opts.hours ?? 48;
  const minGap = opts.minGapHours ?? 12;
  return runJob(ctx, 'predictions', { leagues, hours, minGap }, async () => {
    const now = new Date();
    const upcoming = await ctx.repo.upcomingFixtures(leagues, now.toISOString(), addHours(now, hours).toISOString());
    let n = 0;
    for (const f of upcoming) {
      const last = await ctx.repo.lastApiPredictionAt(f.id);
      if (last && now.getTime() - last.getTime() < minGap * 3_600_000) continue;
      const res = await ctx.api.predictions(f.id);
      const item = res.data[0];
      if (!item) continue;
      n += await ctx.repo.insertApiPrediction(toApiPredictionRow(f.id, item, res.meta.rawResponseId));
    }
    return n;
  });
}

/** One league-season's table(s): upserted, and groups the API no longer sends are removed. Returns rows written. */
async function syncLeagueStandings(ctx: JobContext, league: number, season: number): Promise<number> {
  let n = 0;
  const { data } = await ctx.api.standings({ league, season });
  const sent = new Set<string>();
  for (const item of data) {
    const skipped = standingTeamsWithoutId(item);
    if (skipped.length) ctx.log.warn('standings rows without a team id skipped', { league, season, teams: skipped });
    n += await ctx.repo.upsertStandings(toStandingRows(item));
    for (const g of standingGroupNames(item)) sent.add(g);
  }
  // a group the API no longer sends (renamed) would otherwise stay as a stale table next to the live one
  const dropped = await ctx.repo.pruneStandingGroups(league, season, [...sent]);
  if (dropped) ctx.log.warn('standings groups the API no longer sends were removed', { league, season, rows: dropped, kept: [...sent] });
  return n;
}

export function syncStandings(ctx: JobContext) {
  return runJob(ctx, 'standings', { leagues: ctx.env.TRACKED_LEAGUES }, async () => {
    let n = 0;
    for (const { league, season } of await trackedLeagueSeasons(ctx)) n += await syncLeagueStandings(ctx, league, season);
    return n;
  });
}

/** Heavy (many pages per league) — run weekly. */
export function syncPlayers(ctx: JobContext, opts: { maxPages?: number } = {}) {
  return runJob(ctx, 'players', { leagues: ctx.env.TRACKED_LEAGUES, ...opts }, async () => {
    let n = 0;
    for (const { league, season } of await trackedLeagueSeasons(ctx)) {
      const { data } = await ctx.api.players({ league, season }, opts.maxPages ?? 100);
      const mapped = data.map(toPlayerRows);
      n += await ctx.repo.upsertPlayers(mapped.map((m) => m.player));
      n += await ctx.repo.upsertPlayerSeasonStats(mapped.flatMap((m) => m.seasonStats));
    }
    return n;
  });
}

/**
 * Retention (ADR 0002): drop raw API audit rows older than N days (default 3); odds snapshots are kept for good.
 * Model history of matches that kicked off in the last `modelDays` days (default 3) keeps only what readers use
 * (migration 0065). --vacuum also returns the raw table's space to the OS; --vacuum-model rewrites the two model
 * history tables (one-off after the first full prune: it locks them while it runs).
 */
export function pruneStorage(ctx: JobContext, opts: { days?: number; modelDays?: number; vacuum?: boolean; vacuumModel?: boolean } = {}) {
  const days = opts.days ?? 3;
  const modelDays = opts.modelDays ?? 3;
  return runJob(ctx, 'prune', { days, modelDays, vacuum: !!opts.vacuum, vacuumModel: !!opts.vacuumModel }, async () => {
    const before = await ctx.repo.databaseSizeBytes();
    const raw = await ctx.repo.pruneRawResponses(days);
    const model = await ctx.repo.pruneModelHistory(modelDays);
    if (opts.vacuum) await ctx.repo.vacuumRawResponses();
    if (opts.vacuumModel) await ctx.repo.vacuumModelHistory();
    const after = await ctx.repo.databaseSizeBytes();
    const mb = (b: number) => Math.round(b / 1048576);
    ctx.log.info('storage pruned', {
      rawDeleted: raw,
      modelFixtures: model.fixtures,
      probabilitiesDeleted: model.probabilities,
      candidatesDeleted: model.candidates,
      dbSizeMbBefore: mb(before),
      dbSizeMbAfter: mb(after),
    });
    return raw + model.probabilities + model.candidates;
  });
}
