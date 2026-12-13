/**
 * The featured list of a pick day, chosen once (featured-ai-v2, docs/adr/0014-one-daily-pick-run.md; featured-ai-v3
 * from docs/adr/0015-featured-ai-v3-nations-league.md, featured-ai-v4 from docs/adr/0018-featured-ai-v4-agreement.md, featured-ai-v5 from docs/adr/0028-featured-ai-v5-domestic-cups.md, featured-ai-v6 from docs/adr/0029-featured-ai-v6-majority-confidence.md, featured-ai-v8 from docs/adr/0032-featured-ai-v8-form-tiers.md; the featured-ai-v9 shadow from docs/adr/0034-featured-ai-v9-paper-underdog-shadow.md). A pick day has one list: a day another chosen-once version
 * already listed (the switch day) gets none from this one.
 *
 * Runs hourly after `model:publish`. For the current pick day (14:00 → 14:00 Thai) without a list yet, between
 * 14:00 and LIST_LATEST_HOUR: once every match still ahead has a published round, or once the run's cut-off (16:00)
 * has passed, the list is chosen with the ai-v1 order and caps from the matches not kicked off yet and written in one
 * statement: listed matches CONFIRMED with their rank, every other published match SKIPPED. It never changes after.
 * A day with no qualifying pick has no list (no rows) and is looked at again until LIST_LATEST_HOUR.
 */
import { DAILY_MIN_MINUTES, FEATURED_AI_V8, FEATURED_CONFIGS, majorityConfidence, pointsPerGame, reserveFeatured, type FeaturedCandidate, type FeaturedConfig } from '@fp/analysis';
import { runJob, type JobContext } from '@fp/database';
import { addHours, PICK_RUN_CUTOFF_HOUR, PICK_RUN_HOUR, pickDay } from '@fp/shared';

/** After 20:00 Thai a pick day without a list stays without one (e.g. the switch day, or runs that did not happen). */
export const LIST_LATEST_HOUR = 20;

export interface FeaturedOnceOptions {
  now?: Date;
  config?: FeaturedConfig;
}

/** Points per game over the last 5, picked side minus opponent, from the decision input (featured-ai-v7 gate, ADR 0031). */
export function formGap5(m: { selection: string | null; homeLast5: Parameters<typeof pointsPerGame>[0]; awayLast5: Parameters<typeof pointsPerGame>[0] }): number | null {
  if (m.selection !== 'HOME' && m.selection !== 'AWAY') return null;
  const home = pointsPerGame(m.homeLast5), away = pointsPerGame(m.awayLast5);
  if (home == null || away == null) return null;
  return m.selection === 'HOME' ? home - away : away - home;
}

type Side = { home?: number | null; away?: number | null } | null | undefined;
const both = (x: Side): x is { home: number; away: number } => x != null && typeof x.home === 'number' && typeof x.away === 'number';

/**
 * featured-ai-v9 (ADR 0034): the four "on paper" figures and the market move of a pick, picked side first, from the decision
 * input. xgGap10: (xG for − xG against) over the last 10, picked side minus opponent; rankGap: table places above the
 * opponent; eloPick: Elo expected score; marketMove: no-vig handicap probability now minus at the opening, same line only.
 */
export function paperInputs(m: {
  selection: string | null;
  cmpLast10?: Record<string, Side> | null;
  tableRank?: Side;
  eloHome?: number | null;
  movement?: { opening?: { handicap_home_line?: number | null; handicap_home_probability_no_vig?: number | null } | null; now?: { handicap_home_line?: number | null; handicap_home_probability_no_vig?: number | null } | null } | null;
}): { xgGap10: number | null; rankGap: number | null; eloPick: number | null; marketMove: number | null } {
  if (m.selection !== 'HOME' && m.selection !== 'AWAY') return { xgGap10: null, rankGap: null, eloPick: null, marketMove: null };
  const s = m.selection === 'HOME' ? 1 : -1;
  const xf = m.cmpLast10?.xg_for_avg, xa = m.cmpLast10?.xg_against_avg;
  const xgGap10 = both(xf) && both(xa) ? s * (xf.home - xa.home - (xf.away - xa.away)) : null;
  const rankGap = both(m.tableRank) ? s * (m.tableRank.away - m.tableRank.home) : null;
  const eloPick = m.eloHome == null || !Number.isFinite(m.eloHome) ? null : s === 1 ? m.eloHome : 1 - m.eloHome;
  const o = m.movement?.opening, n = m.movement?.now;
  const sameLine = o?.handicap_home_line != null && o.handicap_home_line === n?.handicap_home_line;
  const marketMove = sameLine && o?.handicap_home_probability_no_vig != null && n?.handicap_home_probability_no_vig != null ? s * (n.handicap_home_probability_no_vig - o.handicap_home_probability_no_vig) : null;
  return { xgGap10, rankGap, eloPick, marketMove };
}

const confidenceOf = (s: string | null) => (s === 'STRONG' ? 'HIGH' : s === 'MEDIUM' ? 'MEDIUM' : s === 'LEAN' ? 'LOW' : null);

export function featuredOnceJob(ctx: JobContext, opts: FeaturedOnceOptions = {}) {
  const cfg = opts.config ?? FEATURED_AI_V8;
  const leagues = ctx.env.TRACKED_LEAGUES;
  // a visible list blocks the other visible versions on its day (the switch day); a shadow list (ADR 0031) only itself
  const onceVersions = cfg.shadow ? [cfg.version] : Object.values(FEATURED_CONFIGS).filter((c) => c.choose === 'ONCE' && !c.shadow).map((c) => c.version);
  if (!onceVersions.includes(cfg.version)) onceVersions.push(cfg.version);
  return runJob(ctx, 'featured', { version: cfg.version }, async () => {
    const now = opts.now ?? new Date();
    const day = pickDay(now);
    if (now >= addHours(day.from, LIST_LATEST_HOUR - PICK_RUN_HOUR)) return 0;
    for (const v of onceVersions) if ((await ctx.repo.featuredRows(day.date, v)).length) return 0;

    const [matches, upcoming] = await Promise.all([
      ctx.repo.featuredDayMatches(leagues, day.from.toISOString(), day.to.toISOString()),
      ctx.repo.fixturesForCandidates(leagues, now.toISOString(), day.to.toISOString()),
    ]);
    const published = new Map(matches.filter((m) => m.predictionId != null).map((m) => [m.fixtureId, m]));
    const soon = addHours(now, DAILY_MIN_MINUTES / 60);
    // the pick day is half open (dailyRoundFor): a 14:00 kick-off belongs to the next one and never waits here
    const waiting = upcoming.filter((f) => f.kickoffAt >= soon && f.kickoffAt < day.to && !published.has(f.id));
    const cutoff = addHours(day.from, PICK_RUN_CUTOFF_HOUR - PICK_RUN_HOUR);
    if (waiting.length && now < cutoff) {
      ctx.log.info('featured: the daily pick run is not finished; the list waits', { date: day.date, version: cfg.version, waiting: waiting.length });
      return 0;
    }

    // nothing is chosen after the whistle: only matches that have not kicked off
    const ahead = [...published.values()].filter((m) => m.kickoffAt > now);
    const candidates: FeaturedCandidate[] = ahead
      .filter((m) => m.kind === 'SIGNAL')
      .map((m) => ({ predictionId: m.predictionId!, fixtureId: m.fixtureId, leagueId: m.leagueId, kickoffAt: m.kickoffAt, supportScore: null, distribution: null, gateEnabled: true, market: m.market ?? undefined, marketProbability: m.marketProbability, engine: m.engine, aiConfidence: confidenceOf(m.signalStrength), voteConfidence: majorityConfidence(m.voteConfidence), dataGaps: m.dataGaps ?? 0, voteAgree: m.voteAgree, line: m.line, formGap5: formGap5(m), ...paperInputs(m) }));
    const listed = reserveFeatured(candidates, [], cfg);
    if (!listed.length) {
      ctx.log.info('featured: no qualifying pick, the day has no list', { date: day.date, version: cfg.version });
      return 0;
    }
    const rankOf = new Map(listed.map((c, i) => [c.fixtureId, i + 1]));
    const rows = ahead.map((m) => {
      const rank = rankOf.get(m.fixtureId) ?? null;
      return { fixtureId: m.fixtureId, leagueId: m.leagueId, phase: rank === null ? ('SKIPPED' as const) : ('CONFIRMED' as const), rank, predictionId: m.predictionId };
    });
    const written = await ctx.repo.insertFeaturedList(day.date, cfg.version, rows);
    ctx.log.info('featured', { date: day.date, version: cfg.version, listed: listed.map((c) => c.fixtureId), written });
    return written ? rows.length : 0;
  });
}
