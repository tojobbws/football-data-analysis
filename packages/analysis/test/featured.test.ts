import { describe, expect, it } from 'vitest';
import { FEATURED_AI_V1, FEATURED_AI_V2, FEATURED_AI_V3, FEATURED_AI_V4, FEATURED_AI_V5, FEATURED_AI_V6, FEATURED_AI_V7, FEATURED_AI_V8, FEATURED_AI_V9, isTrap, marketMovedToPick, paperStrength, PAPER_FLAGS, formTier, inFavouriteZone, FEATURED_CONFIGS, FORM_GAP_MAX, pointsPerGame, underdogNotAhead, majorityConfidence, FEATURED_V1, FEATURED_V2, blendedProbability, featuredVerdict, isFeaturedEligible, trialSide, type TrialPick, lockFeatured, reserveFeatured, type FeaturedCandidate } from '../src/index.js';

const at = (h: number) => new Date(Date.UTC(2026, 9, 17, h));
const pick = (fixtureId: number, leagueId: number, supportScore: number, over: Partial<FeaturedCandidate> = {}): FeaturedCandidate => ({
  predictionId: fixtureId * 10,
  fixtureId,
  leagueId,
  kickoffAt: at(12),
  supportScore,
  distribution: { win: 0.6, halfWin: 0, push: 0, halfLoss: 0, loss: 0.4 },
  gateEnabled: true,
  ...over,
});
const ids = (r: FeaturedCandidate[]) => r.map((c) => c.fixtureId);

describe('daily featured list', () => {
  it('needs a fair win chance of at least 0.55 (half outcomes as half, pushes left out) and an open gate', () => {
    expect(isFeaturedEligible(pick(1, 39, 5))).toBe(true);
    // 0.5 win + 0.1 half win + 0.2 push + 0.2 loss -> 0.55 / (0.55 + 0.2) = 0.733
    expect(isFeaturedEligible(pick(1, 39, 5, { distribution: { win: 0.5, halfWin: 0.1, push: 0.2, halfLoss: 0, loss: 0.2 } }))).toBe(true);
    expect(isFeaturedEligible(pick(1, 39, 5, { distribution: { win: 0.54, halfWin: 0, push: 0, halfLoss: 0, loss: 0.46 } }))).toBe(false);
    expect(isFeaturedEligible(pick(1, 39, 5, { gateEnabled: false }))).toBe(false);
    expect(isFeaturedEligible(pick(1, 296, 5))).toBe(false); // Thai League 1 is outside the featured scope
  });

  it('ranks by support score, earlier kickoff then fixture id on ties, at most 5', () => {
    const r = reserveFeatured(
      [pick(1, 39, 3), pick(2, 140, 9), pick(3, 135, 5, { kickoffAt: at(18) }), pick(4, 78, 5, { kickoffAt: at(15) }), pick(5, 61, 7), pick(6, 88, 1), pick(7, 94, 2)],
      [],
    );
    expect(ids(r)).toEqual([2, 5, 4, 3, 1]);
  });

  it('at most 2 per league, counting matches already confirmed', () => {
    expect(ids(reserveFeatured([pick(1, 39, 9), pick(2, 39, 8), pick(3, 39, 7), pick(4, 140, 1)], []))).toEqual([1, 2, 4]);
    expect(ids(reserveFeatured([pick(2, 39, 8), pick(3, 39, 7), pick(4, 140, 1)], [{ fixtureId: 1, leagueId: 39 }]))).toEqual([2, 4]);
  });

  it('never fills by relaxing the threshold: fewer than the target stays fewer', () => {
    const weak = { distribution: { win: 0.5, halfWin: 0, push: 0, halfLoss: 0, loss: 0.5 } };
    const r = reserveFeatured([pick(1, 39, 9), pick(2, 140, 8, weak), pick(3, 135, 7, weak)], []);
    expect(ids(r)).toEqual([1]);
    expect(r.length).toBeLessThan(FEATURED_V1.target);
  });

  it('confirmed matches keep their slots; the rest of the day fills only the free ones', () => {
    const confirmed = [1, 2, 3, 4].map((fixtureId) => ({ fixtureId, leagueId: 100 + fixtureId }));
    expect(ids(reserveFeatured([pick(5, 39, 1), pick(6, 140, 9)], confirmed))).toEqual([6]);
    expect(reserveFeatured([pick(6, 140, 9)], [...confirmed, { fixtureId: 5, leagueId: 105 }])).toEqual([]);
    // a confirmed match offered again is not reserved twice
    expect(ids(reserveFeatured([pick(1, 101, 99), pick(6, 140, 9)], confirmed))).toEqual([6]);
  });

  it('locks a match as confirmed only if it holds a reserved slot at its LINEUP round; a drop frees the slot', () => {
    // morning: 1..5 reserved, 6 is sixth
    const morning = reserveFeatured([1, 2, 3, 4, 5, 6].map((i) => pick(i, 100 + i, 10 - i)), []);
    expect(ids(morning)).toEqual([1, 2, 3, 4, 5]);

    // match 1 at LINEUP: its pick changed and is no longer eligible -> dropped, 6 moves up
    const run = reserveFeatured([pick(1, 101, 9, { gateEnabled: false }), ...[2, 3, 4, 5, 6].map((i) => pick(i, 100 + i, 10 - i))], []);
    expect(lockFeatured(1, run)).toBe('DROPPED');
    expect(ids(run)).toEqual([2, 3, 4, 5, 6]);
    expect(lockFeatured(2, run)).toBe('CONFIRMED');
  });

  it('verdict: collect 150, then both CLV and fair hit rate must beat all LINEUP picks; extend once to 300', () => {
    const side = (n: number, win: number, clv: number) =>
      trialSide(Array.from({ length: n }, (_, i): TrialPick => ({ status: i < win ? 'WIN' : 'LOSS', clv })));
    expect(featuredVerdict(side(149, 100, 0.05), side(1000, 500, 0)).verdict).toBe('COLLECTING');
    expect(featuredVerdict(side(150, 90, 0.02), side(1000, 500, 0.01)).verdict).toBe('PASS');
    expect(featuredVerdict(side(150, 90, 0.0), side(1000, 500, 0.01)).verdict).toBe('EXTEND'); // CLV not better
    expect(featuredVerdict(side(150, 70, 0.02), side(1000, 500, 0.01)).verdict).toBe('EXTEND'); // hit rate not better
    expect(featuredVerdict(side(300, 140, 0.02), side(1000, 500, 0.01)).verdict).toBe('FAIL');
  });
});

describe('featured-ai-v1 (ADR 0012)', () => {
  const ai = (fixtureId: number, leagueId: number, over: Partial<FeaturedCandidate> = {}): FeaturedCandidate =>
    pick(fixtureId, leagueId, 0, { supportScore: null, distribution: null, engine: 'hybrid-ai-v1', aiConfidence: 'MEDIUM', dataGaps: 2, market: 'ASIAN_HANDICAP', ...over });

  it('takes a Hybrid AI pick of MEDIUM or higher confidence, AH or Over/Under; LOW, rules picks and excluded leagues stay out', () => {
    expect(isFeaturedEligible(ai(1, 39), FEATURED_AI_V1)).toBe(true);
    expect(isFeaturedEligible(ai(1, 39, { market: 'OVER_UNDER' }), FEATURED_AI_V1)).toBe(true);
    expect(isFeaturedEligible(ai(1, 39, { aiConfidence: 'HIGH' }), FEATURED_AI_V1)).toBe(true);
    expect(isFeaturedEligible(ai(1, 39, { aiConfidence: 'LOW' }), FEATURED_AI_V1)).toBe(false);
    expect(isFeaturedEligible(ai(1, 39, { engine: 'rules-v0.6' }), FEATURED_AI_V1)).toBe(false);
    expect(isFeaturedEligible(ai(1, 296), FEATURED_AI_V1)).toBe(false);
    // an AI pick has no distribution, so the rules' lists never take it
    expect(isFeaturedEligible(ai(1, 39), FEATURED_V2)).toBe(false);
  });

  it('orders: big five first, then fewer data gaps, then earlier kick-off', () => {
    const r = reserveFeatured(
      [
        ai(1, 88, { dataGaps: 0 }), // Eredivisie: not a priority league
        ai(2, 39, { dataGaps: 3 }),
        ai(3, 140, { dataGaps: 1, kickoffAt: at(18) }),
        ai(4, 78, { dataGaps: 1, kickoffAt: at(15) }),
        ai(5, 94, { dataGaps: 0, kickoffAt: at(10) }),
      ],
      [],
      FEATURED_AI_V1,
    );
    expect(ids(r)).toEqual([4, 3, 2, 5, 1]);
  });

  it('the AI confidence comes first: a HIGH pick outside the big five goes before a MEDIUM one inside', () => {
    const r = reserveFeatured([ai(1, 39), ai(2, 88, { aiConfidence: 'HIGH' }), ai(3, 140)], [], FEATURED_AI_V1);
    expect(ids(r)).toEqual([2, 1, 3]);
  });

  it('keeps the caps (2 per league, 5 per day) and never fills by relaxing the rules', () => {
    const r = reserveFeatured([ai(1, 39), ai(2, 39), ai(3, 39), ai(4, 140), ai(5, 135), ai(6, 78), ai(7, 61)], [], FEATURED_AI_V1);
    expect(ids(r)).toEqual([1, 2, 4, 5, 6]);
    expect(reserveFeatured([ai(1, 39, { aiConfidence: 'LOW' })], [], FEATURED_AI_V1)).toEqual([]);
  });
});

describe('featured-ai-v3 (ADR 0015)', () => {
  const ai = (fixtureId: number, leagueId: number, over: Partial<FeaturedCandidate> = {}): FeaturedCandidate =>
    pick(fixtureId, leagueId, 0, { supportScore: null, distribution: null, engine: 'hybrid-ai-v1', aiConfidence: 'MEDIUM', dataGaps: 2, market: 'ASIAN_HANDICAP', ...over });

  it('takes the Nations League; the other national-team competitions, Thai League 1 and the ASEAN club cup stay out', () => {
    expect(isFeaturedEligible(ai(1, 5), FEATURED_AI_V3)).toBe(true);
    expect(isFeaturedEligible(ai(1, 5), FEATURED_AI_V2)).toBe(false);
    for (const league of [536, 36, 7, 296, 1129]) expect(isFeaturedEligible(ai(1, league), FEATURED_AI_V3)).toBe(false);
    expect(isFeaturedEligible(ai(1, 5, { aiConfidence: 'LOW' }), FEATURED_AI_V3)).toBe(false);
  });

  it('up to 5 Nations League matches a day; every other league keeps the cap of 2', () => {
    const unl = [1, 2, 3, 4, 5, 6].map((i) => ai(i, 5));
    expect(ids(reserveFeatured(unl, [], FEATURED_AI_V3))).toEqual([1, 2, 3, 4, 5]);
    expect(ids(reserveFeatured([ai(1, 39), ai(2, 39), ai(3, 39), ai(4, 5), ai(5, 5)], [], FEATURED_AI_V3))).toEqual([1, 2, 4, 5]);
  });

  it('keeps the ai-v1 order: the big five before the Nations League on equal confidence', () => {
    expect(ids(reserveFeatured([ai(1, 5, { dataGaps: 0 }), ai(2, 39, { dataGaps: 3 })], [], FEATURED_AI_V3))).toEqual([2, 1]);
  });
});

describe('featured-ai-v4 (ADR 0018)', () => {
  const ai = (fixtureId: number, leagueId: number, over: Partial<FeaturedCandidate> = {}): FeaturedCandidate =>
    pick(fixtureId, leagueId, 0, { supportScore: null, distribution: null, engine: 'hybrid-ai-v1', aiConfidence: 'MEDIUM', dataGaps: 2, market: 'ASIAN_HANDICAP', voteAgree: 2, ...over });

  it('3 of 3 answers before 2 of 3, ahead of the big five, fewer gaps and kick-off; unknown agreement last', () => {
    // 1: big five, no gaps, 2 of 3. 2: Nations League, more gaps, 3 of 3. 3: before v1.6 (one answer)
    const list = reserveFeatured([ai(1, 39, { dataGaps: 0 }), ai(2, 5, { dataGaps: 4, voteAgree: 3 }), ai(3, 39, { voteAgree: null })], [], FEATURED_AI_V4);
    expect(ids(list)).toEqual([2, 1, 3]);
    // ai-v3 ignores the agreement
    expect(ids(reserveFeatured([ai(1, 39, { dataGaps: 0 }), ai(2, 5, { dataGaps: 4, voteAgree: 3 })], [], FEATURED_AI_V3))).toEqual([1, 2]);
  });

  it('no cap per league: one league may fill the day, still at most 5', () => {
    const pl = [1, 2, 3, 4, 5, 6].map((i) => ai(i, 39, { voteAgree: 3 }));
    expect(ids(reserveFeatured(pl, [], FEATURED_AI_V4))).toEqual([1, 2, 3, 4, 5]);
    expect(ids(reserveFeatured(pl, [], FEATURED_AI_V3))).toEqual([1, 2]);
  });

  it('keeps the ai-v3 scope: LOW confidence, Thai League 1 and the other national-team competitions stay out', () => {
    expect(isFeaturedEligible(ai(1, 5, { voteAgree: 3 }), FEATURED_AI_V4)).toBe(true);
    expect(isFeaturedEligible(ai(1, 39, { aiConfidence: 'LOW', voteAgree: 3 }), FEATURED_AI_V4)).toBe(false);
    for (const league of [536, 36, 7, 296, 1129, 143]) expect(isFeaturedEligible(ai(1, league, { voteAgree: 3 }), FEATURED_AI_V4)).toBe(false);
  });
});

describe('featured-ai-v5 (ADR 0028)', () => {
  const ai = (fixtureId: number, leagueId: number, over: Partial<FeaturedCandidate> = {}): FeaturedCandidate =>
    pick(fixtureId, leagueId, 0, { supportScore: null, distribution: null, engine: 'hybrid-ai-v1', aiConfidence: 'MEDIUM', dataGaps: 2, market: 'ASIAN_HANDICAP', voteAgree: 3, ...over });
  const cups = [48, 45, 143, 137, 81, 66];

  it('every domestic cup, the Copa del Rey included, may be listed; ai-v4 still leaves the Copa del Rey out', () => {
    for (const league of cups) expect(isFeaturedEligible(ai(1, league), FEATURED_AI_V5)).toBe(true);
    expect(isFeaturedEligible(ai(1, 143), FEATURED_AI_V4)).toBe(false);
  });

  it('puts no condition on the data of either side: a cup tie with many gaps is listed', () => {
    expect(isFeaturedEligible(ai(1, 143, { dataGaps: 9 }), FEATURED_AI_V5)).toBe(true);
    expect(ids(reserveFeatured([ai(1, 143, { dataGaps: 9 })], [], FEATURED_AI_V5))).toEqual([1]);
  });

  it('keeps the rest of ai-v4: scope, order, no cap per league, at most 5', () => {
    for (const league of [536, 36, 7, 296, 1129]) expect(isFeaturedEligible(ai(1, league), FEATURED_AI_V5)).toBe(false);
    expect(isFeaturedEligible(ai(1, 39, { aiConfidence: 'LOW' }), FEATURED_AI_V5)).toBe(false);
    expect(ids(reserveFeatured([ai(1, 39, { voteAgree: 2 }), ai(2, 143, { voteAgree: 3 })], [], FEATURED_AI_V5))).toEqual([2, 1]);
    expect(ids(reserveFeatured([1, 2, 3, 4, 5, 6].map((i) => ai(i, 81)), [], FEATURED_AI_V5))).toEqual([1, 2, 3, 4, 5]);
  });

  it('is a chosen-once version the job knows by name', () => {
    expect(FEATURED_CONFIGS['featured-ai-v5']).toBe(FEATURED_AI_V5);
    expect(FEATURED_AI_V5.choose).toBe('ONCE');
  });
});

describe('featured-ai-v6 (ADR 0029)', () => {
  const ai = (fixtureId: number, leagueId: number, over: Partial<FeaturedCandidate> = {}): FeaturedCandidate =>
    pick(fixtureId, leagueId, 0, { supportScore: null, distribution: null, engine: 'hybrid-ai-v1', aiConfidence: 'MEDIUM', voteConfidence: 'MEDIUM', dataGaps: 2, market: 'ASIAN_HANDICAP', voteAgree: 3, ...over });

  it('majorityConfidence: the level at least two answers on the pick side stated', () => {
    expect(majorityConfidence({ high: 0, mediumOrHigh: 2 })).toBe('MEDIUM'); // LOW, MEDIUM, MEDIUM (Liverpool, 2 Dec 2026)
    expect(majorityConfidence({ high: 0, mediumOrHigh: 1 })).toBe('LOW'); // LOW, LOW, MEDIUM (Newcastle vs Man Utd)
    expect(majorityConfidence({ high: 2, mediumOrHigh: 3 })).toBe('HIGH');
    expect(majorityConfidence({ high: 1, mediumOrHigh: 2 })).toBe('MEDIUM');
    expect(majorityConfidence({ high: 0, mediumOrHigh: 0 })).toBe('LOW');
    expect(majorityConfidence(null)).toBeNull();
  });

  it('reads the majority: stored LOW with a MEDIUM majority is in, stored MEDIUM with a LOW majority is out; ai-v5 the reverse', () => {
    const liverpool = ai(1, 39, { aiConfidence: 'LOW', voteConfidence: 'MEDIUM' });
    const lowMajority = ai(2, 39, { aiConfidence: 'MEDIUM', voteConfidence: 'LOW' });
    expect(isFeaturedEligible(liverpool, FEATURED_AI_V6)).toBe(true);
    expect(isFeaturedEligible(lowMajority, FEATURED_AI_V6)).toBe(false);
    expect(isFeaturedEligible(liverpool, FEATURED_AI_V5)).toBe(false);
    expect(isFeaturedEligible(lowMajority, FEATURED_AI_V5)).toBe(true);
  });

  it('a pick without votes (before prompt v1.6) falls back to the stored confidence', () => {
    expect(isFeaturedEligible(ai(1, 39, { aiConfidence: 'MEDIUM', voteConfidence: null }), FEATURED_AI_V6)).toBe(true);
    expect(isFeaturedEligible(ai(1, 39, { aiConfidence: 'LOW', voteConfidence: null }), FEATURED_AI_V6)).toBe(false);
  });

  it('orders HIGH before MEDIUM by the majority, after agreement, as ai-v5 does with the stored level', () => {
    const list = reserveFeatured([ai(1, 39, { aiConfidence: 'HIGH', voteConfidence: 'MEDIUM' }), ai(2, 140, { aiConfidence: 'MEDIUM', voteConfidence: 'HIGH' })], [], FEATURED_AI_V6);
    expect(ids(list)).toEqual([2, 1]);
    expect(ids(reserveFeatured([ai(1, 39, { voteAgree: 2, voteConfidence: 'HIGH' }), ai(2, 140, { voteAgree: 3 })], [], FEATURED_AI_V6))).toEqual([2, 1]);
  });

  it('keeps the rest of ai-v5 and is a chosen-once version the job knows by name', () => {
    const { version, confidenceFrom, ...rest } = FEATURED_AI_V6;
    const { version: v5, confidenceFrom: c5, ...rest5 } = FEATURED_AI_V5;
    expect(rest).toEqual(rest5);
    expect([version, confidenceFrom, v5, c5]).toEqual(['featured-ai-v6', 'MAJORITY', 'featured-ai-v5', undefined]);
    expect(FEATURED_CONFIGS['featured-ai-v6']).toBe(FEATURED_AI_V6);
  });
});

describe('featured-ai-v7, shadow (ADR 0031)', () => {
  const ai = (fixtureId: number, leagueId: number, over: Partial<FeaturedCandidate> = {}): FeaturedCandidate =>
    pick(fixtureId, leagueId, 0, { supportScore: null, distribution: null, engine: 'hybrid-ai-v1', aiConfidence: 'MEDIUM', voteConfidence: 'MEDIUM', dataGaps: 2, market: 'ASIAN_HANDICAP', voteAgree: 3, line: 0.25, formGap5: 0, ...over });

  it('pointsPerGame: (3 W + D) / matches of the last 5, null without matches', () => {
    expect(pointsPerGame({ wins: 3, draws: 1, matches: 5 })).toBeCloseTo(2);
    expect(pointsPerGame({ wins: 0, draws: 0, matches: 0 })).toBeNull();
    expect(pointsPerGame({ wins: 1, draws: null, matches: 5 })).toBeNull();
    expect(pointsPerGame(null)).toBeNull();
  });

  it('the gate: handicap, line >= 0, form lead of at most 0.6 points per game; missing figures are out', () => {
    expect(FORM_GAP_MAX).toBe(0.6);
    expect(underdogNotAhead({ market: 'ASIAN_HANDICAP', line: 0.75, formGap5: -1.2 })).toBe(true);
    expect(underdogNotAhead({ market: 'ASIAN_HANDICAP', line: 0, formGap5: 0.6 })).toBe(true); // level, lead exactly 0.6
    expect(underdogNotAhead({ market: 'ASIAN_HANDICAP', line: 0.5, formGap5: 2.2 - 1.6 })).toBe(true); // 0.6000000000000001
    expect(underdogNotAhead({ market: 'ASIAN_HANDICAP', line: 0.5, formGap5: 0.8 })).toBe(false); // ahead on form
    expect(underdogNotAhead({ market: 'ASIAN_HANDICAP', line: -0.25, formGap5: -1 })).toBe(false); // giving goals
    expect(underdogNotAhead({ market: 'OVER_UNDER', line: 2.5, formGap5: 0 })).toBe(false);
    expect(underdogNotAhead({ market: 'ASIAN_HANDICAP', line: null, formGap5: 0 })).toBe(false);
    expect(underdogNotAhead({ market: 'ASIAN_HANDICAP', line: 0.5, formGap5: null })).toBe(false);
  });

  it('is ai-v6 plus the gate: the gate only removes, the order of what is left is ai-v6s', () => {
    const fav = ai(1, 39, { line: -0.75, voteAgree: 3 });
    const ahead = ai(2, 39, { formGap5: 1, voteAgree: 3 });
    const dogA = ai(3, 140, { voteAgree: 2 });
    const dogB = ai(4, 88, { voteAgree: 3 });
    const low = ai(5, 39, { voteConfidence: 'LOW' });
    expect(ids(reserveFeatured([fav, ahead, dogA, dogB, low], [], FEATURED_AI_V6))).toEqual([1, 2, 4, 3]);
    expect(ids(reserveFeatured([fav, ahead, dogA, dogB, low], [], FEATURED_AI_V7))).toEqual([4, 3]);
    for (const c of [dogA, dogB]) expect(isFeaturedEligible(c, FEATURED_AI_V7)).toBe(isFeaturedEligible(c, FEATURED_AI_V6));
    expect(ids(reserveFeatured([1, 2, 3, 4, 5, 6].map((i) => ai(i, 81)), [], FEATURED_AI_V7))).toEqual([1, 2, 3, 4, 5]);
  });

  it('is a shadow, chosen-once version the job knows by name; the rest is ai-v6', () => {
    const { version, gate, shadow, allowOverUnder, ...rest } = FEATURED_AI_V7;
    const { version: v6, gate: g6, shadow: s6, allowOverUnder: o6, ...rest6 } = FEATURED_AI_V6;
    expect(rest).toEqual(rest6);
    expect([version, gate, shadow, allowOverUnder]).toEqual(['featured-ai-v7', 'UNDERDOG_NOT_AHEAD', true, false]);
    expect([v6, g6, s6]).toEqual(['featured-ai-v6', undefined, undefined]);
    expect(FEATURED_CONFIGS['featured-ai-v7']).toBe(FEATURED_AI_V7);
    expect(FEATURED_AI_V7.choose).toBe('ONCE');
  });
});

describe('featured-ai-v8, live (ADR 0032)', () => {
  // an underdog-or-level pick on form (tier 2) unless the override says otherwise
  const ai = (fixtureId: number, leagueId: number, over: Partial<FeaturedCandidate> = {}): FeaturedCandidate =>
    pick(fixtureId, leagueId, 0, { supportScore: null, distribution: null, engine: 'hybrid-ai-v1', aiConfidence: 'MEDIUM', voteConfidence: 'MEDIUM', dataGaps: 2, market: 'ASIAN_HANDICAP', voteAgree: 3, line: 0.25, formGap5: 0.2, ...over });
  const against = { formGap5: -0.8 }; // the AI picked against the side ahead on the last 5: tier 1
  const zone = { line: -0.75, formGap5: 0.4 }; // giving 0.75 and not against the form: tier 3

  it('config: 4 a day, 4 per league (no league cap), handicap only, chosen once, live, ai-v6 scope', () => {
    expect([FEATURED_AI_V8.version, FEATURED_AI_V8.maxPerDay, FEATURED_AI_V8.maxPerLeague, FEATURED_AI_V8.allowOverUnder, FEATURED_AI_V8.choose, FEATURED_AI_V8.shadow]).toEqual(['featured-ai-v8', 4, 4, false, 'ONCE', undefined]);
    expect(FEATURED_AI_V8.leagueCaps).toEqual({});
    expect(FEATURED_AI_V8.excludedLeagues).toEqual(FEATURED_AI_V6.excludedLeagues);
    expect(FEATURED_AI_V8.priorityLeagues).toEqual([39, 140, 78, 135, 61]);
    expect(FEATURED_CONFIGS['featured-ai-v8']).toBe(FEATURED_AI_V8);
  });

  it('formTier: against the form is 1, the favourite zone -1.0 to -0.5 is 3, everything else (null line too) is 2', () => {
    expect(formTier({ line: 0.25, formGap5: -0.1 })).toBe(1);
    expect(formTier({ line: -0.75, formGap5: -0.1 })).toBe(1); // tier 1 wins over the zone
    expect(formTier({ line: 0.25, formGap5: 0 })).toBe(2); // level on form is not against it
    expect(formTier({ line: 0.25, formGap5: 0.9 })).toBe(2);
    expect(formTier({ line: -1.25, formGap5: 0.5 })).toBe(2);
    expect(formTier({ line: -0.25, formGap5: 0.5 })).toBe(2);
    expect(formTier({ line: null, formGap5: null })).toBe(2);
    for (const line of [-1, -0.75, -0.5]) expect(formTier({ line, formGap5: 0.5 })).toBe(3);
    expect([-1.25, -0.25, 0].map(inFavouriteZone)).toEqual([false, false, false]);
  });

  it('a missing last_5 on either side is never tier 1 (formGap5 null), whatever the line', () => {
    expect(formTier({ line: 0.5, formGap5: null })).toBe(2);
    expect(formTier({ line: -0.75, formGap5: null })).toBe(3);
  });

  it('LOW confidence is listed (stored or majority), like any other level; a rules pick and Over/Under are not', () => {
    for (const level of ['LOW', 'MEDIUM', 'HIGH'] as const) expect(isFeaturedEligible(ai(1, 39, { aiConfidence: level, voteConfidence: level }), FEATURED_AI_V8)).toBe(true);
    expect(isFeaturedEligible(ai(1, 39, { aiConfidence: 'LOW', voteConfidence: 'LOW' }), FEATURED_AI_V6)).toBe(false);
    expect(isFeaturedEligible(ai(1, 39, { aiConfidence: null, voteConfidence: null }), FEATURED_AI_V8)).toBe(true); // before the vote existed
    expect(isFeaturedEligible(ai(1, 39, { engine: 'rules-v0.6' }), FEATURED_AI_V8)).toBe(false);
    expect(isFeaturedEligible(ai(1, 39, { market: 'OVER_UNDER', line: 2.5 }), FEATURED_AI_V8)).toBe(false);
    expect(isFeaturedEligible(ai(1, 296), FEATURED_AI_V8)).toBe(false); // an excluded league
  });

  it('tier 1 before tier 2 before tier 3, whatever the confidence, the agreement or the league', () => {
    const t3 = ai(1, 39, { ...zone, aiConfidence: 'HIGH', voteConfidence: 'HIGH', voteAgree: 3 });
    const t2 = ai(2, 39, { aiConfidence: 'MEDIUM', voteAgree: 3 });
    const t1 = ai(3, 88, { ...against, aiConfidence: 'LOW', voteConfidence: 'LOW', voteAgree: 2 }); // LOW, 2 of 3, not a big-five league
    expect(ids(reserveFeatured([t3, t2, t1], [], FEATURED_AI_V8))).toEqual([3, 2, 1]);
  });

  it('agreement of the three answers and confidence do not order: inside a tier the big five, then data gaps, kick-off, fixture id', () => {
    const list = reserveFeatured(
      [
        ai(10, 88, { voteAgree: 3, aiConfidence: 'HIGH', voteConfidence: 'HIGH', dataGaps: 0 }), // not big five
        ai(11, 39, { voteAgree: 2, aiConfidence: 'LOW', voteConfidence: 'LOW', dataGaps: 3 }), // big five, 3 gaps
        ai(12, 140, { voteAgree: 2, dataGaps: 1, kickoffAt: at(20) }), // big five, 1 gap
        ai(13, 135, { voteAgree: 2, dataGaps: 1, kickoffAt: at(14) }), // big five, 1 gap, earlier
        ai(14, 78, { voteAgree: 2, dataGaps: 1, kickoffAt: at(14) }), // same kick-off: fixture id
      ],
      [],
      FEATURED_AI_V8,
    );
    expect(ids(list)).toEqual([13, 14, 12, 11]); // the fifth (10, not big five) is cut by the cap of 4
    // the order inside the tier is the same for tier 1
    expect(ids(reserveFeatured([ai(21, 88, { ...against }), ai(22, 61, { ...against, dataGaps: 5 })], [], FEATURED_AI_V8))).toEqual([22, 21]);
  });

  it('keeps at most 4 a day and fills the free slots tier by tier; tier 3 only when tiers 1 and 2 are short', () => {
    const t1 = [1, 2].map((i) => ai(i, 39, against));
    const t2 = [3, 4, 5].map((i) => ai(i, 140));
    const t3 = [6, 7].map((i) => ai(i, 78, zone));
    expect(ids(reserveFeatured([...t3, ...t2, ...t1], [], FEATURED_AI_V8))).toEqual([1, 2, 3, 4]); // tier 3 never enters
    expect(ids(reserveFeatured([...t3, ...t2.slice(0, 1), ...t1], [], FEATURED_AI_V8))).toEqual([1, 2, 3, 6]); // short by one: tier 3 fills
    expect(ids(reserveFeatured(t3, [], FEATURED_AI_V8))).toEqual([6, 7]); // a short day stays short
    expect(reserveFeatured([], [], FEATURED_AI_V8)).toEqual([]);
    expect(ids(reserveFeatured([1, 2, 3, 4, 5, 6].map((i) => ai(i, 39, against)), [], FEATURED_AI_V8))).toEqual([1, 2, 3, 4]); // 4 from one league: no league cap below 4
  });

  it('is ai-v6 with the 4-a-day cap, the any-confidence floor, the form-tier order and no Over/Under', () => {
    const { version, maxPerDay, maxPerLeague, allowOverUnder, confidenceFloor, order, rankByAgreement, gate, ...rest } = FEATURED_AI_V8;
    const { version: v6, maxPerDay: d6, maxPerLeague: l6, allowOverUnder: o6, rankByAgreement: r6, ...rest6 } = FEATURED_AI_V6;
    expect(rest).toEqual(rest6);
    expect([confidenceFloor, order, rankByAgreement, o6, gate]).toEqual(['ANY', 'FORM_TIERS', false, true, 'NO_MARKET_MOVE']);
    expect([d6, l6, r6]).toEqual([5, 5, true]);
  });
});

describe('featured-ai-v9, shadow (ADR 0034)', () => {
  // a pick that looks weaker on paper on every figure, unless the override says otherwise
  const ai = (fixtureId: number, leagueId: number, over: Partial<FeaturedCandidate> = {}): FeaturedCandidate =>
    pick(fixtureId, leagueId, 0, { supportScore: null, distribution: null, engine: 'hybrid-ai-v1', aiConfidence: 'MEDIUM', voteConfidence: 'MEDIUM', dataGaps: 2, market: 'ASIAN_HANDICAP', voteAgree: 3, line: 0.25, formGap5: 0, xgGap10: -0.5, rankGap: -6, eloPick: 0.4, marketMove: 0, ...over });

  it('paperStrength counts the four "stronger on paper" flags; an unknown figure raises none', () => {
    expect(PAPER_FLAGS).toEqual({ formGap5: 0.6, xgGap10: 0.3, rankGap: 5, eloPick: 0.6, marketMove: 0.02, deepLine: -0.75 });
    expect(paperStrength({ formGap5: 0, xgGap10: -0.5, rankGap: -6, eloPick: 0.4 })).toBe(0);
    expect(paperStrength({ formGap5: 0.6, xgGap10: 0.29, rankGap: 4, eloPick: 0.59 })).toBe(0); // every figure just under its flag
    expect(paperStrength({ formGap5: 0.8, xgGap10: 0.3, rankGap: 5, eloPick: 0.6 })).toBe(4); // every figure on or over
    expect(paperStrength({ formGap5: 1, xgGap10: null, rankGap: null, eloPick: null })).toBe(1);
    expect(paperStrength({ formGap5: null, xgGap10: null, rankGap: null, eloPick: null })).toBe(0);
  });

  it('isTrap: giving 0.75 or more with 3 of 3, or the price moved 2 points or more toward the pick; handicap only', () => {
    expect(isTrap({ market: 'ASIAN_HANDICAP', line: -0.75, voteAgree: 3, marketMove: null })).toBe(true);
    expect(isTrap({ market: 'ASIAN_HANDICAP', line: -1.5, voteAgree: 3, marketMove: null })).toBe(true);
    expect(isTrap({ market: 'ASIAN_HANDICAP', line: -0.75, voteAgree: 2, marketMove: null })).toBe(false); // 2 of 3
    expect(isTrap({ market: 'ASIAN_HANDICAP', line: -0.75, voteAgree: null, marketMove: null })).toBe(false); // no votes
    expect(isTrap({ market: 'ASIAN_HANDICAP', line: -0.5, voteAgree: 3, marketMove: null })).toBe(false);
    expect(isTrap({ market: 'ASIAN_HANDICAP', line: 0.5, voteAgree: 3, marketMove: 0.02 })).toBe(true);
    expect(isTrap({ market: 'ASIAN_HANDICAP', line: 0.5, voteAgree: 3, marketMove: 0.019 })).toBe(false);
    expect(isTrap({ market: 'ASIAN_HANDICAP', line: 0.5, voteAgree: 3, marketMove: -0.05 })).toBe(false); // moved against: kept
    expect(isTrap({ market: 'OVER_UNDER', line: -1, voteAgree: 3, marketMove: 0.1 })).toBe(false);
  });

  it('traps are out; the rest is ordered by fewest flags, then the big five, data gaps, kick-off, fixture id; 4 a day', () => {
    const trapDeep = ai(1, 39, { line: -1, voteAgree: 3 });
    const trapMove = ai(2, 39, { marketMove: 0.03 });
    const strong2 = ai(3, 39, { formGap5: 1, eloPick: 0.7 }); // 2 flags, big five
    const strong1 = ai(4, 88, { rankGap: 8 }); // 1 flag, not big five
    const weak0 = ai(5, 88); // 0 flags, not big five
    const weak0big = ai(6, 140, { dataGaps: 4 }); // 0 flags, big five
    expect(ids(reserveFeatured([trapDeep, trapMove, strong2, strong1, weak0, weak0big], [], FEATURED_AI_V9))).toEqual([6, 5, 4, 3]);
    expect(ids(reserveFeatured([trapDeep, trapMove], [], FEATURED_AI_V9))).toEqual([]); // a day of traps has no list
    expect(isFeaturedEligible(ai(7, 39, { line: -0.75, voteAgree: 2 }), FEATURED_AI_V9)).toBe(true);
    expect(isFeaturedEligible(ai(7, 39, { aiConfidence: 'LOW', voteConfidence: 'LOW' }), FEATURED_AI_V9)).toBe(true); // any confidence, as ai-v8
    expect(isFeaturedEligible(ai(7, 296), FEATURED_AI_V9)).toBe(false); // excluded league, as ai-v8
    expect(ids(reserveFeatured([1, 2, 3, 4, 5].map((i) => ai(i, 39)), [], FEATURED_AI_V9))).toEqual([1, 2, 3, 4]);
  });

  it('is ai-v8 with the NO_TRAPS gate and the PAPER_UNDERDOG order, a shadow version the job knows by name', () => {
    const { version, gate, order, shadow, ...rest } = FEATURED_AI_V9;
    const { version: v8, gate: g8, order: o8, shadow: s8, ...rest8 } = FEATURED_AI_V8;
    expect(rest).toEqual(rest8);
    expect([version, gate, order, shadow]).toEqual(['featured-ai-v9', 'NO_TRAPS', 'PAPER_UNDERDOG', true]);
    expect([v8, g8, o8, s8]).toEqual(['featured-ai-v8', 'NO_MARKET_MOVE', 'FORM_TIERS', undefined]);
    expect(FEATURED_CONFIGS['featured-ai-v9']).toBe(FEATURED_AI_V9);
    expect(FEATURED_AI_V9.choose).toBe('ONCE');
  });
});

describe('featured-ai-v8 market-move gate (owner 2026-12-13, ADR 0034)', () => {
  const ai = (fixtureId: number, over: Partial<FeaturedCandidate> = {}): FeaturedCandidate =>
    pick(fixtureId, 39, 0, { supportScore: null, distribution: null, engine: 'hybrid-ai-v1', aiConfidence: 'MEDIUM', voteConfidence: 'MEDIUM', dataGaps: 2, market: 'ASIAN_HANDICAP', voteAgree: 3, line: 0.25, formGap5: -0.8, marketMove: 0, ...over });

  it('leaves out a pick whose price moved 2 points or more toward it; a move against it, a small one or none stays', () => {
    expect(marketMovedToPick({ market: 'ASIAN_HANDICAP', marketMove: 0.02 })).toBe(true);
    expect(marketMovedToPick({ market: 'ASIAN_HANDICAP', marketMove: 0.0199 })).toBe(false);
    expect(marketMovedToPick({ market: 'ASIAN_HANDICAP', marketMove: -0.08 })).toBe(false);
    expect(marketMovedToPick({ market: 'ASIAN_HANDICAP', marketMove: null })).toBe(false);
    expect(marketMovedToPick({ market: 'OVER_UNDER', marketMove: 0.1 })).toBe(false);
    expect(ids(reserveFeatured([ai(1, { marketMove: 0.05 }), ai(2), ai(3, { marketMove: null }), ai(4, { marketMove: -0.04 })], [], FEATURED_AI_V8))).toEqual([2, 3, 4]);
  });

  it('only removes: the deep 3/3 favourite is still listed by v8 (ADR 0033 keeps -0.75 / -1 unpublished upstream)', () => {
    expect(isFeaturedEligible(ai(1, { line: -1.25, voteAgree: 3, formGap5: 0.4 }), FEATURED_AI_V8)).toBe(true);
    expect(isFeaturedEligible(ai(1, { line: -1.25, voteAgree: 3, formGap5: 0.4 }), FEATURED_AI_V9)).toBe(false);
  });
});

describe('featured-v2 (ADR 0006)', () => {
  const p = (fixtureId: number, leagueId: number, model: number, market: number | null, over: Partial<FeaturedCandidate> = {}) =>
    pick(fixtureId, leagueId, 0, { modelProbability: model, marketProbability: market, market: 'ASIAN_HANDICAP', ...over });

  it('blends the model with the market; without a market quote it falls back to the model', () => {
    expect(blendedProbability({ modelProbability: 0.6, marketProbability: 0.5 }, 0.5)).toBeCloseTo(0.55);
    expect(blendedProbability({ modelProbability: 0.6, marketProbability: null }, 0.5)).toBe(0.6);
    expect(blendedProbability({ modelProbability: null, marketProbability: 0.5 }, 0.5)).toBeNull();
  });

  it('ranks by the blended probability, not by the edge over the market', () => {
    // the high-edge pick (model 0.62 vs market 0.50) sits below the one the market also backs
    const r = reserveFeatured([p(1, 39, 0.62, 0.5), p(2, 140, 0.6, 0.58)], [], FEATURED_V2);
    expect(ids(r)).toEqual([2, 1]);
  });

  it('keeps Over/Under out until it has a second signal, but not in v1', () => {
    const ou = p(1, 39, 0.6, 0.55, { market: 'OVER_UNDER' });
    expect(isFeaturedEligible(ou, FEATURED_V2)).toBe(false);
    expect(isFeaturedEligible(ou, FEATURED_V1)).toBe(true);
  });
});
