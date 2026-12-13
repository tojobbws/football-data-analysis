/**
 * Daily featured list (คู่เด่นประจำวัน, ADR 0004): up to 5 of a football day's Game Compass picks (4 from featured-ai-v8, ADR 0032).
 * Only real picks are ranked (never a separate opinion), so the list never contradicts a match page.
 *
 * Every run recomputes the reserved slots from the matches not locked yet; a match is locked at its
 * LINEUP round: CONFIRMED if it holds a reserved slot at that moment, DROPPED otherwise. Confirmed
 * matches keep their slot and count towards the caps; a locked match never comes back.
 */
import { fairProbability, type OutcomeDistribution } from './settlement.js';
import type { TrialSide, TrialVerdict } from './shadow-rules.js';

export interface FeaturedConfig {
  version: string;
  /** minimum fair win chance of the pick (half outcomes as half, pushes left out) */
  minFairWin: number;
  maxPerLeague: number;
  /** a league's own cap, in place of maxPerLeague (featured-ai-v3: the Nations League, one league of many groups) */
  leagueCaps?: Readonly<Record<number, number>>;
  maxPerDay: number;
  /** wanted per day; never reached by relaxing the thresholds, only reported */
  target: number;
  /** tracked, but outside the featured scope */
  excludedLeagues: readonly number[];
  /** how qualifying picks are ranked: the support score (edge over the market), or the model blended with the market */
  rankBy: 'SUPPORT' | 'BLENDED';
  /** weight of the model in the blended probability (the rest is the market's no-vig probability) */
  modelWeight: number;
  /** Over/Under needs a second independent signal (ADR 0006) that does not exist yet, so v2 leaves it out */
  allowOverUnder: boolean;
  /** MODEL: picks of the rules engine, ranked by probability. AI: picks of the Hybrid AI, which have no model probability (ADR 0012) */
  pool: 'MODEL' | 'AI';
  /** AI pool: leagues listed first (the big five) */
  priorityLeagues: readonly number[];
  /**
   * HOURLY: slots are reserved every hour and locked match by match (v1, v2, ai-v1, per football day).
   * ONCE: the list of a pick day is chosen once, after the daily pick run, and confirmed at once (ai-v2, ADR 0014).
   */
  choose?: 'HOURLY' | 'ONCE';
  /** AI pool: how many of the Hybrid AI's three answers gave the pick (3 of 3 before 2 of 3) comes first in the order (featured-ai-v4, ADR 0018) */
  rankByAgreement?: boolean;
  /**
   * AI pool: which confidence the floor and the order read. STORED (default, ai-v1 to ai-v5): the one stored on the
   * pick, i.e. the first answer on the majority side. MAJORITY (featured-ai-v6, ADR 0029): the level at least two of
   * the three answers on the pick's side stated (majorityConfidence); a pick without votes falls back to STORED.
   */
  confidenceFrom?: 'STORED' | 'MAJORITY';
  /**
   * AI pool: a code gate on top of the floor (featured-ai-v7, ADR 0031). UNDERDOG_NOT_AHEAD: a handicap pick on the side
   * getting goals or level (line >= 0) whose points per game over the last 5 are at most FORM_GAP_MAX above the
   * opponent's; a pick without that figure is out. NO_TRAPS (featured-ai-v9, ADR 0034): isTrap() picks are out.
   * NO_MARKET_MOVE (featured-ai-v8 from pick day 2026-12-13, ADR 0034): marketMovedToPick() picks are out.
   */
  gate?: 'UNDERDOG_NOT_AHEAD' | 'NO_TRAPS' | 'NO_MARKET_MOVE';
  /**
   * AI pool: the lowest confidence that may be listed. MEDIUM (default, ai-v1 to ai-v7): MEDIUM or HIGH. ANY (featured-ai-v8,
   * ADR 0032): every Hybrid AI pick, LOW (LEAN) included.
   */
  confidenceFloor?: 'MEDIUM' | 'ANY';
  /**
   * AI pool: FORM_TIERS (featured-ai-v8, ADR 0032) orders by formTier (against the recent form first, then picks outside the
   * favourite zone, then the rest) and ignores agreement and confidence. PAPER_UNDERDOG (featured-ai-v9, ADR 0034) orders by
   * paperStrength, fewest flags first, then v8's tie-breaks. Default: the ai-v1 to ai-v6 order.
   */
  order?: 'FORM_TIERS' | 'PAPER_UNDERDOG';
  /**
   * A shadow list (featured-ai-v7, ADR 0031): chosen and stored like any chosen-once list, admin only, never shown to
   * visitors. It neither blocks nor is blocked by the visible list of the same pick day.
   */
  shadow?: boolean;
}

/** ADR 0031: the largest lead in points per game over the last 5 (picked side minus opponent) the v7 gate lets through. */
export const FORM_GAP_MAX = 0.6;

/** Points per game over a team's last 5 matches in the Hybrid AI input (`last_5`); null without matches. */
export function pointsPerGame(last5: { wins?: number | null; draws?: number | null; matches?: number | null } | null | undefined): number | null {
  if (!last5 || !last5.matches || last5.wins == null || last5.draws == null) return null;
  return (3 * last5.wins + last5.draws) / last5.matches;
}

/** The featured-ai-v7 gate (ADR 0031), pre-registered on 2026-12-03 from scripts/research/featured-miss-drivers.ts. */
export function underdogNotAhead(c: Pick<FeaturedCandidate, 'market' | 'line' | 'formGap5'>): boolean {
  if (c.market !== 'ASIAN_HANDICAP') return false;
  if (c.line == null || c.line < 0) return false;
  if (c.formGap5 == null) return false;
  return c.formGap5 <= FORM_GAP_MAX + 1e-9;
}

/**
 * ADR 0034 (featured-ai-v9, shadow): the thresholds of the four "stronger on paper" flags and of the two traps, fixed on
 * 2026-12-13 from scripts/research/featured-criteria-sweep.ts. Any change is a new version.
 */
export const PAPER_FLAGS = { formGap5: 0.6, xgGap10: 0.3, rankGap: 5, eloPick: 0.6, marketMove: 0.02, deepLine: -0.75 } as const;

/**
 * featured-ai-v9 (ADR 0034): how many of four facts known at 14:00 make the picked side look the stronger one, 0 to 4.
 * 1) points per game over the last 5 lead by more than 0.6; 2) xG for minus against over the last 10 better by 0.3 or more;
 * 3) 5 or more places higher in the league table; 4) Elo expected score 0.60 or more. An unknown figure raises no flag.
 */
export function paperStrength(c: Pick<FeaturedCandidate, 'formGap5' | 'xgGap10' | 'rankGap' | 'eloPick'>): number {
  const f = PAPER_FLAGS;
  return [
    c.formGap5 != null && c.formGap5 > f.formGap5 + 1e-9,
    c.xgGap10 != null && c.xgGap10 >= f.xgGap10 - 1e-9,
    c.rankGap != null && c.rankGap >= f.rankGap,
    c.eloPick != null && c.eloPick >= f.eloPick - 1e-9,
  ].filter(Boolean).length;
}

/**
 * featured-ai-v9 gate (ADR 0034): a handicap pick giving 0.75 goals or more that all three answers gave, or one whose no-vig
 * price moved toward the picked side by 2 points or more between the opening and the decision on an unchanged line.
 */
export function isTrap(c: Pick<FeaturedCandidate, 'market' | 'line' | 'voteAgree' | 'marketMove'>): boolean {
  if (c.market !== 'ASIAN_HANDICAP') return false;
  if (c.line != null && c.line <= PAPER_FLAGS.deepLine + 1e-9 && (c.voteAgree ?? 0) >= 3) return true;
  return marketMovedToPick(c);
}

/**
 * ADR 0034: the no-vig handicap price moved toward the picked side by 2 points or more between the opening and the decision,
 * on an unchanged line. The featured-ai-v8 gate from pick day 2026-12-13 (owner) and half of v9's trap. Unknown is not a move.
 */
export function marketMovedToPick(c: Pick<FeaturedCandidate, 'market' | 'marketMove'>): boolean {
  return c.market === 'ASIAN_HANDICAP' && c.marketMove != null && c.marketMove >= PAPER_FLAGS.marketMove - 1e-9;
}

/** The AI's confidence in the evidence, as stored on its published pick (STRONG = HIGH, MEDIUM, LEAN = LOW). */
export type AiConfidence = 'HIGH' | 'MEDIUM' | 'LOW';

/**
 * The confidence most of the three answers stated (ADR 0029): HIGH when at least two answers on the pick's side said
 * HIGH, MEDIUM when at least two said MEDIUM or HIGH, LOW otherwise. Null before prompt v1.6 (one answer, no votes).
 * `high` and `mediumOrHigh` count only the answers that gave the pick's side.
 */
export function majorityConfidence(votes: { high: number; mediumOrHigh: number } | null): AiConfidence | null {
  if (!votes) return null;
  return votes.high >= 2 ? 'HIGH' : votes.mediumOrHigh >= 2 ? 'MEDIUM' : 'LOW';
}

/** Frozen for the shadow trial (ADR 0004): any change is a new version and the count restarts. */
export const FEATURED_V1: FeaturedConfig = {
  version: 'featured-v1',
  minFairWin: 0.55,
  maxPerLeague: 2,
  maxPerDay: 5,
  target: 3,
  // national-team competitions (5 UNL, 536 CONCACAF NL, 36 AFCON qual., 7 Asian Cup) stay out of v1 to ai-v2;
  // 536/36/7 were added 2026-11-09 before they were tracked, so no version's pool changed. ai-v3 takes UNL (ADR 0015).
  // Copa del Rey (143) likewise, added 2026-11-10 before it was tracked.
  excludedLeagues: [296, 5, 1129, 536, 36, 7, 143],
  rankBy: 'SUPPORT',
  modelWeight: 1,
  allowOverUnder: true,
  pool: 'MODEL',
  priorityLeagues: [],
};

/** ADR 0006: ranked by the model blended 50/50 with the market; the edge stays a gate (already one of the pick rules). */
export const FEATURED_V2: FeaturedConfig = {
  ...FEATURED_V1,
  version: 'featured-v2',
  rankBy: 'BLENDED',
  modelWeight: 0.5,
  allowOverUnder: false,
};

/**
 * ADR 0012: the list for Hybrid AI picks. Asian handicap and Over/Under, only a pick the AI is at least MEDIUM sure of.
 * Order is editorial, declared before any result: the big five leagues, fewer data gaps, earlier kick-off.
 * Caps and excluded leagues are those of v1/v2. A new version, so its count starts again (ADR 0004).
 */
export const FEATURED_AI_V1: FeaturedConfig = {
  ...FEATURED_V1,
  version: 'featured-ai-v1',
  allowOverUnder: true,
  pool: 'AI',
  priorityLeagues: [39, 140, 78, 135, 61],
};

/**
 * ADR 0014: the list of a pick day (14:00 → 14:00 Thai), chosen once after the daily pick run with the order, pool
 * and caps of ai-v1, every listed match confirmed at once (no DROPPED). A new version, so its count starts again.
 */
export const FEATURED_AI_V2: FeaturedConfig = {
  ...FEATURED_AI_V1,
  version: 'featured-ai-v2',
  choose: 'ONCE',
};

/**
 * ADR 0015: ai-v2 with the UEFA Nations League (5) in scope, up to 5 of its matches a day (it is one league of many
 * groups). The other national-team competitions stay out. A new version, so its count starts again.
 */
export const FEATURED_AI_V3: FeaturedConfig = {
  ...FEATURED_AI_V2,
  version: 'featured-ai-v3',
  excludedLeagues: [296, 1129, 536, 36, 7, 143],
  leagueCaps: { 5: 5 },
};

/**
 * ADR 0018: ai-v3 ordered first by how many of the AI's three answers gave the pick (3 of 3, then 2 of 3), then the
 * ai-v1 order. No cap per league: the day's cap of 5 is the only one. Leagues in scope and the MEDIUM floor stay those
 * of ai-v3. A new version, so its count starts again.
 */
export const FEATURED_AI_V4: FeaturedConfig = {
  ...FEATURED_AI_V3,
  version: 'featured-ai-v4',
  // as many as the day holds: no league is capped below the day's 5
  maxPerLeague: FEATURED_AI_V3.maxPerDay,
  leagueCaps: {},
  rankByAgreement: true,
};

/**
 * ADR 0028: ai-v4 with the domestic cups in scope. The Copa del Rey leaves the leagues left out, and the four cups added
 * with ADR 0027 (FA Cup, Coppa Italia, DFB-Pokal, Coupe de France) were never in it, so every domestic cup may be listed,
 * with no condition on the data of either side. Order, pool, caps and the single choice are those of ai-v4. A new version,
 * so its count starts again.
 */
export const FEATURED_AI_V5: FeaturedConfig = {
  ...FEATURED_AI_V4,
  version: 'featured-ai-v5',
  excludedLeagues: [296, 1129, 536, 36, 7],
};

/**
 * ADR 0029: ai-v5 with the confidence most of the three answers stated in place of the first answer's. The floor
 * (MEDIUM or higher) and the order read majorityConfidence; scope, caps, order and the single choice are those of
 * ai-v5. Chosen because the stored level depends on which answer came first, not because it was shown to pick better:
 * the 2026-12-02 replay (scripts/research/featured-confidence-rule.ts) found no measurable difference. A new version,
 * so its count starts again.
 */
export const FEATURED_AI_V6: FeaturedConfig = {
  ...FEATURED_AI_V5,
  version: 'featured-ai-v6',
  confidenceFrom: 'MAJORITY',
};

/**
 * ADR 0031, SHADOW ONLY: ai-v6 plus one code gate, UNDERDOG_NOT_AHEAD (handicap only, the picked side gets goals or is
 * level, and leads the opponent by at most 0.6 points per game over the last 5). Floor, scope, order and the 5-a-day
 * cap are ai-v6's; Over/Under is out. Stored next to ai-v6 for the pre-registered comparison (review at 60 settled
 * v7 picks or 4 weeks); visitors keep seeing ai-v6.
 */
export const FEATURED_AI_V7: FeaturedConfig = {
  ...FEATURED_AI_V6,
  version: 'featured-ai-v7',
  allowOverUnder: false,
  gate: 'UNDERDOG_NOT_AHEAD',
  shadow: true,
};

/**
 * ADR 0032, LIVE: replaces ai-v6 from its first pick day. Handicap picks only, every confidence (LOW included), at most 4 a
 * day with no cap per league, chosen once. Order (formTier): 1) the AI picked against the side ahead on the last 5, 2) the
 * line is not in the -1.0 to -0.5 favourite zone, 3) the rest, as a last resort; inside a tier the big five, fewer data
 * gaps, earlier kick-off, fixture id. Agreement of the three answers and the AI's confidence are not read. Scope and the
 * excluded leagues are ai-v6's. A new version, so its count starts again.
 */
export const FEATURED_AI_V8: FeaturedConfig = {
  ...FEATURED_AI_V6,
  version: 'featured-ai-v8',
  maxPerDay: 4,
  maxPerLeague: 4,
  allowOverUnder: false,
  confidenceFloor: 'ANY',
  order: 'FORM_TIERS',
  rankByAgreement: false,
  // owner 2026-12-13 (ADR 0034): a pick whose price moved 2+ points toward it before the decision is left out, from that pick day
  gate: 'NO_MARKET_MOVE',
};

/**
 * ADR 0034, SHADOW ONLY: ai-v8's pool and size (handicap only, any confidence, 4 a day, chosen once) with the NO_TRAPS gate
 * and the PAPER_UNDERDOG order: the picks that look weakest on paper (fewest paperStrength flags) first, then the big five,
 * fewer data gaps, earlier kick-off, fixture id. Stored beside ai-v8 for the pre-registered comparison; visitors keep ai-v8.
 */
export const FEATURED_AI_V9: FeaturedConfig = {
  ...FEATURED_AI_V8,
  version: 'featured-ai-v9',
  gate: 'NO_TRAPS',
  order: 'PAPER_UNDERDOG',
  shadow: true,
};

/** Every version by name, for the report and the job that chooses a pick day's list. */
export const FEATURED_CONFIGS: Readonly<Record<string, FeaturedConfig>> = Object.fromEntries(
  [FEATURED_V1, FEATURED_V2, FEATURED_AI_V1, FEATURED_AI_V2, FEATURED_AI_V3, FEATURED_AI_V4, FEATURED_AI_V5, FEATURED_AI_V6, FEATURED_AI_V7, FEATURED_AI_V8, FEATURED_AI_V9].map((c) => [c.version, c]),
);

/** ADR 0032: the favourite zone of the handicap line (giving between half a goal and one goal), inclusive. */
export function inFavouriteZone(line: number | null | undefined): boolean {
  return line != null && line >= -1.0 && line <= -0.5;
}

/**
 * featured-ai-v8 tier (ADR 0032), lower is listed first. 1: the pick is against the side with the better last-5 points per
 * game (formGap5 < 0; unknown on either side is never tier 1). 2: not tier 1 and the line is outside the favourite zone
 * (an unknown line counts as outside). 3: the rest, used only to fill a day.
 */
export function formTier(c: Pick<FeaturedCandidate, 'line' | 'formGap5'>): 1 | 2 | 3 {
  if (c.formGap5 != null && c.formGap5 < -1e-9) return 1;
  return inFavouriteZone(c.line) ? 3 : 2;
}

/** The current pick of a match not locked yet. */
export interface FeaturedCandidate {
  predictionId: number;
  fixtureId: number;
  leagueId: number;
  kickoffAt: Date;
  /** pool MODEL only */
  supportScore: number | null;
  /** pool MODEL only: the model's outcome distribution of the pick (an AI pick has none) */
  distribution: OutcomeDistribution | null;
  /** pool AI only */
  engine?: string | null;
  aiConfidence?: AiConfidence | null;
  /** pool AI only: majorityConfidence of the pick's decision (null before prompt v1.6); read when cfg.confidenceFrom is MAJORITY */
  voteConfidence?: AiConfidence | null;
  /** pool AI only: items the decision lists as missing data; fewer is better */
  dataGaps?: number;
  /** pool AI only: how many of the AI's three answers gave this pick (null before prompt v1.6, which asked once) */
  voteAgree?: number | null;
  /** the pick's market passes the league's tuning gate */
  gateEnabled: boolean;
  market?: string;
  /** pool AI, featured-ai-v7 gate: the pick's own line (negative = giving goals) */
  line?: number | null;
  /** pool AI, featured-ai-v7 gate: points per game over the last 5, picked side minus opponent (null without both figures) */
  formGap5?: number | null;
  /** pool AI, featured-ai-v9 (ADR 0034): xG for minus xG against over the last 10, picked side minus opponent */
  xgGap10?: number | null;
  /** pool AI, featured-ai-v9: league-table places the picked side stands above the opponent (negative = below) */
  rankGap?: number | null;
  /** pool AI, featured-ai-v9: Elo expected score of the picked side, 0 to 1 */
  eloPick?: number | null;
  /** pool AI, featured-ai-v9: change of the picked side's no-vig handicap probability, opening to decision, same line only */
  marketMove?: number | null;
  modelProbability?: number | null;
  marketProbability?: number | null;
}

/** Probability the list is ranked by: model and no-vig market blended; without a market quote, the model alone. */
export function blendedProbability(c: Pick<FeaturedCandidate, 'modelProbability' | 'marketProbability'>, modelWeight: number): number | null {
  if (c.modelProbability == null) return null;
  if (c.marketProbability == null) return c.modelProbability;
  return modelWeight * c.modelProbability + (1 - modelWeight) * c.marketProbability;
}

function rankScore(c: FeaturedCandidate, cfg: FeaturedConfig): number {
  return cfg.rankBy === 'BLENDED' ? (blendedProbability(c, cfg.modelWeight) ?? -1) : (c.supportScore ?? -1);
}

/** The confidence a version reads: the stored one, or (ai-v6) the majority's, falling back to the stored one without votes. */
function confidenceFor(c: FeaturedCandidate, cfg: FeaturedConfig): AiConfidence | null | undefined {
  return cfg.confidenceFrom === 'MAJORITY' && c.voteConfidence != null ? c.voteConfidence : c.aiConfidence;
}

/**
 * Pool AI order (ADR 0012): the AI's confidence, then on a tie priority leagues, fewer data gaps, earlier kick-off, fixture id.
 * featured-ai-v4 (ADR 0018) puts the agreement of the three answers first: 3 of 3 before 2 of 3 (unknown counts as none).
 */
function compareAi(a: FeaturedCandidate, b: FeaturedCandidate, cfg: FeaturedConfig): number {
  if (cfg.order === 'PAPER_UNDERDOG') {
    // featured-ai-v9 (ADR 0034): fewest "stronger on paper" flags, then v8's tie-breaks
    const pri = (c: FeaturedCandidate) => (cfg.priorityLeagues.includes(c.leagueId) ? 0 : 1);
    return paperStrength(a) - paperStrength(b) || pri(a) - pri(b) || (a.dataGaps ?? 0) - (b.dataGaps ?? 0) || a.kickoffAt.getTime() - b.kickoffAt.getTime() || a.fixtureId - b.fixtureId;
  }
  if (cfg.order === 'FORM_TIERS') {
    // featured-ai-v8 (ADR 0032): tier, then big five, fewer data gaps, earlier kick-off, fixture id; no agreement, no confidence
    const pri = (c: FeaturedCandidate) => (cfg.priorityLeagues.includes(c.leagueId) ? 0 : 1);
    return formTier(a) - formTier(b) || pri(a) - pri(b) || (a.dataGaps ?? 0) - (b.dataGaps ?? 0) || a.kickoffAt.getTime() - b.kickoffAt.getTime() || a.fixtureId - b.fixtureId;
  }
  const agree = (c: FeaturedCandidate) => (cfg.rankByAgreement ? -(c.voteAgree ?? 0) : 0);
  const conf = (c: FeaturedCandidate) => (confidenceFor(c, cfg) === 'HIGH' ? 0 : 1);
  const pri = (c: FeaturedCandidate) => (cfg.priorityLeagues.includes(c.leagueId) ? 0 : 1);
  return agree(a) - agree(b) || conf(a) - conf(b) || pri(a) - pri(b) || (a.dataGaps ?? 0) - (b.dataGaps ?? 0) || a.kickoffAt.getTime() - b.kickoffAt.getTime() || a.fixtureId - b.fixtureId;
}

export interface LockedSlot {
  fixtureId: number;
  leagueId: number;
}

export function isFeaturedEligible(c: FeaturedCandidate, cfg: FeaturedConfig = FEATURED_V1): boolean {
  if (!cfg.allowOverUnder && c.market === 'OVER_UNDER') return false;
  if (cfg.excludedLeagues.includes(c.leagueId)) return false;
  if (cfg.pool === 'AI') {
    const conf = confidenceFor(c, cfg);
    if (cfg.gate === 'UNDERDOG_NOT_AHEAD' && !underdogNotAhead(c)) return false;
    if (cfg.gate === 'NO_TRAPS' && isTrap(c)) return false;
    if (cfg.gate === 'NO_MARKET_MOVE' && marketMovedToPick(c)) return false;
    if (c.engine !== 'hybrid-ai-v1') return false;
    return cfg.confidenceFloor === 'ANY' || conf === 'MEDIUM' || conf === 'HIGH';
  }
  return c.gateEnabled && c.distribution != null && fairProbability(c.distribution) >= cfg.minFairWin;
}

/**
 * Reserved slots for the rest of the day, best first. `confirmed` are the day's matches already locked
 * into the list; `candidates` must hold only matches not locked yet (a dropped match is never offered again).
 */
export function reserveFeatured(candidates: FeaturedCandidate[], confirmed: LockedSlot[], cfg: FeaturedConfig = FEATURED_V1): FeaturedCandidate[] {
  const taken = new Set(confirmed.map((s) => s.fixtureId));
  const perLeague = new Map<number, number>();
  for (const s of confirmed) perLeague.set(s.leagueId, (perLeague.get(s.leagueId) ?? 0) + 1);

  const ranked = candidates
    .filter((c) => !taken.has(c.fixtureId) && isFeaturedEligible(c, cfg))
    .sort((a, b) => (cfg.pool === 'AI' ? compareAi(a, b, cfg) : rankScore(b, cfg) - rankScore(a, cfg) || a.kickoffAt.getTime() - b.kickoffAt.getTime() || a.fixtureId - b.fixtureId));

  const out: FeaturedCandidate[] = [];
  for (const c of ranked) {
    if (confirmed.length + out.length >= cfg.maxPerDay) break;
    if (out.some((o) => o.fixtureId === c.fixtureId)) continue;
    const n = perLeague.get(c.leagueId) ?? 0;
    if (n >= (cfg.leagueCaps?.[c.leagueId] ?? cfg.maxPerLeague)) continue;
    perLeague.set(c.leagueId, n + 1);
    out.push(c);
  }
  return out;
}

/** Decision for a match reaching its LINEUP lock, given the slots reserved in the same run. */
export function lockFeatured(fixtureId: number, reserved: FeaturedCandidate[]): 'CONFIRMED' | 'DROPPED' {
  return reserved.some((r) => r.fixtureId === fixtureId) ? 'CONFIRMED' : 'DROPPED';
}

/** Criteria fixed before any result (ADR 0004), judged on confirmed LINEUP selections. */
export const FEATURED_TRIAL = { minPicks: 150, extendTo: 300 } as const;

/** Featured selections against all LINEUP picks of the same period: CLV and fair hit rate must both be higher. */
export function featuredVerdict(featured: TrialSide, all: TrialSide, t: typeof FEATURED_TRIAL = FEATURED_TRIAL) {
  const criteria = {
    enoughPicks: featured.settled >= t.minPicks,
    clvBetter: featured.clvMean !== null && all.clvMean !== null && featured.clvMean > all.clvMean,
    fairBetter: featured.fairHitRate !== null && all.fairHitRate !== null && featured.fairHitRate > all.fairHitRate,
  };
  const verdict: TrialVerdict = !criteria.enoughPicks
    ? 'COLLECTING'
    : criteria.clvBetter && criteria.fairBetter
      ? 'PASS'
      : featured.settled < t.extendTo
        ? 'EXTEND'
        : 'FAIL';
  return { verdict, criteria };
}
