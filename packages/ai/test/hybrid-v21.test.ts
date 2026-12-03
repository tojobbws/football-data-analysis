/**
 * Hybrid AI v2.1 (EXPERIMENTAL, ADR 0021): aggregates the AI used to compute itself are given in the input; the
 * prompt forbids new calculations; a rejected answer is asked again with its exact violations. The v2.0 baseline and
 * the number guard are unchanged.
 */
import { describe, expect, it } from 'vitest';
import type { HybridOption } from '@fp/analysis';
import {
  allowedNumbers,
  createOpenAIHybridDeciderV21,
  HYBRID_PROMPT_VERSION,
  HYBRID_PROMPT_VERSION_V21,
  HYBRID_SYSTEM_PROMPT,
  HYBRID_SYSTEM_PROMPT_V21,
  inventedNumbers,
  locateViolations,
  NO_CALCULATION_RULE_V21,
  retryFeedbackV21,
  validateHybridOutput,
  withAggregatesV21,
  averagesWithoutCount,
  AVERAGE_COUNT_RULE_V211,
  PLAIN_WORDS_RULE_V211,
  enforceCutoffV211,
  HYBRID_PROMPT_VERSION_V211,
  HYBRID_SYSTEM_PROMPT_V211,
  prepareHybridInputV211,
  validateHybridOutputV211,
  COMPARISON_GUIDE_V211,
  SYMMETRIC_COMPARISON_RULE_V211,
  MARKET_MOVEMENT_RULE_V211,
} from '../src/index.js';

const match = (date: string, venue: 'HOME' | 'AWAY', score: string, xgFor: number | null, xgAgainst: number | null, np?: [number | null, number | null]) => ({
  date_utc: date,
  venue,
  opponent: 'X',
  score_for_against: score,
  xg_for: xgFor,
  xg_against: xgAgainst,
  ...(np ? { npxg_for: np[0], npxg_against: np[1] } : {}),
});

const input = (): Record<string, unknown> => ({
  match: { home: 'Canada', away: 'Guatemala', competition: 'WC Qualification', kickoff_utc: '2026-11-16T23:00:00.000Z' },
  home_team: {
    name: 'Canada',
    recent_matches: [
      match('2026-11-13', 'HOME', '4-1', 1.71, 2.3, [1.71, 1.51]),
      match('2026-10-14', 'AWAY', '0-0', null, null, [null, null]),
      match('2026-10-10', 'HOME', '2-2', 1.2, 0.8, [0.41, 0.8]),
    ],
    last_10: { matches: 3, goals_for_avg: 2, goals_against_avg: 1, xg_for_avg: 1.46, xg_against_avg: 1.55 },
    last_5: { matches: 3, goals_for_avg: 2, goals_against_avg: 1, xg_for_avg: 1.46, xg_against_avg: 1.55 },
    home_matches_in_last_10: { matches: 2, goals_for_avg: 3, goals_against_avg: 1.5 },
    league_table: { rank: 1, points: 11, goalDiff: 9, played: 5 },
    rest_days_before_this_match: 3.1,
  },
  away_team: {
    name: 'Guatemala',
    recent_matches: [match('2026-11-13', 'AWAY', '1-1', 0.9, 1.4)],
    last_10: { matches: 1, goals_for_avg: 1, goals_against_avg: 1, xg_for_avg: 0.9, xg_against_avg: 1.4 },
    last_5: { matches: 1, goals_for_avg: 1, goals_against_avg: 1, xg_for_avg: 0.9, xg_against_avg: 1.4 },
    away_matches_in_last_10: { matches: 1, goals_for_avg: 1, goals_against_avg: 1 },
    league_table: { rank: 3, points: 5, goalDiff: -2, played: 5 },
    rest_days_before_this_match: 2.6,
  },
  market: { asian_handicap: { options: [] }, over_under: { options: [] } },
  data_quality: { missing: ['no xG for 1 recent matches'] },
});

describe('withAggregatesV21', () => {
  it('adds per-match totals, null when a part is missing (never zero)', () => {
    const out = withAggregatesV21(input());
    const ms = (out.home_team as { recent_matches: Array<Record<string, unknown>> }).recent_matches;
    expect(ms[0]).toMatchObject({ goals_total: 5, xg_total: 4.01, npxg_total: 3.22 });
    expect(ms[1]).toMatchObject({ goals_total: 0, xg_total: null, npxg_total: null });
    // inputs before v1.5 have no npxG: no npxg_total key at all
    const away = (out.away_team as { recent_matches: Array<Record<string, unknown>> }).recent_matches[0]!;
    expect(away).toMatchObject({ goals_total: 2, xg_total: 2.3 });
    expect('npxg_total' in away).toBe(false);
  });

  it('adds window sums and averages over only the matches that have the value, with the count', () => {
    const t = withAggregatesV21(input()).home_team as Record<string, Record<string, unknown>>;
    expect(t.last_10).toMatchObject({
      goals_for_sum: 6,
      goals_against_sum: 3,
      goals_total_sum: 9,
      goals_total_avg: 3,
      goal_difference_avg: 1,
      xg_for_sum: 2.91,
      xg_against_sum: 3.1,
      xg_total_sum: 6.01,
      xg_total_avg: 3.01,
      xg_total_matches: 2,
      npxg_total_avg: 2.22,
      npxg_total_matches: 2,
    });
    // the existing window values are kept
    expect(t.last_10).toMatchObject({ matches: 3, xg_for_avg: 1.46 });
    // the venue window counts only the venue's matches (2 home matches of the first 10)
    expect(t.home_matches_in_last_10).toMatchObject({ goals_total_sum: 9, goals_total_avg: 4.5, xg_total_matches: 2 });
  });

  it('puts the two teams side by side with their sum and gap, and the table and rest-day gaps', () => {
    const c = withAggregatesV21(input()).comparison as Record<string, Record<string, unknown>>;
    // v2.1.1: each side's match count beside the average (2 home matches with xG, 1 away)
    expect(c.last_5!.xg_for_avg).toEqual({ home: 1.46, away: 0.9, sum: 2.36, gap_home_minus_away: 0.56, home_matches: 2, away_matches: 1 });
    expect(c.league_table!.points).toEqual({ home: 11, away: 5, gap_home_minus_away: 6 });
    expect(c.rest_days).toEqual({ home: 3.1, away: 2.6, gap_home_minus_away: 0.5 });
  });

  it('documents the definitions in data_quality and keeps what was there', () => {
    const dq = withAggregatesV21(input()).data_quality as Record<string, unknown>;
    expect(dq.missing).toEqual(['no xG for 1 recent matches']);
    expect(String((dq.aggregates as Record<string, string>).per_window)).toContain('never counted as zero');
  });

  it('does not change the given input (the stored v2.0 snapshot stays as it was)', () => {
    const before = input();
    const copy = structuredClone(before);
    withAggregatesV21(before);
    expect(before).toEqual(copy);
  });

  it('makes the AI\'s own totals traceable without loosening the guard', () => {
    const text = 'นัดล่าสุดมี 5 ประตูและ xG รวม 4.01';
    expect(inventedNumbers(text, allowedNumbers(input()))).toEqual(['4.01']);
    expect(inventedNumbers(text, allowedNumbers(withAggregatesV21(input())))).toEqual([]);
    // a total that is not one of the given aggregates is still rejected
    expect(inventedNumbers('xG รวม 4.37', allowedNumbers(withAggregatesV21(input())))).toEqual(['4.37']);
  });
});

describe('prompt v2.1', () => {
  it('keeps v2.0 as the locked baseline and adds the owner\'s rule and the no-vig wording', () => {
    expect(HYBRID_PROMPT_VERSION).toBe('hybrid-ai-v2.0');
    expect(HYBRID_PROMPT_VERSION_V21).toBe('hybrid-ai-v2.1');
    expect(HYBRID_SYSTEM_PROMPT_V21).toContain(NO_CALCULATION_RULE_V21);
    expect(HYBRID_SYSTEM_PROMPT_V21).toContain('ราคาที่ตัดค่าน้ำแล้ว');
    expect(HYBRID_SYSTEM_PROMPT_V21).toContain('goals_total');
    expect(HYBRID_SYSTEM_PROMPT_V21.startsWith(HYBRID_SYSTEM_PROMPT.split('\n\nOutput rules:')[0]!)).toBe(true);
    expect(HYBRID_SYSTEM_PROMPT).not.toContain(NO_CALCULATION_RULE_V21);
  });
});

const options: HybridOption[] = [
  { side: 'FAVORITE', market: 'ASIAN_HANDICAP', selection: 'HOME', line: -2.25, odds: 1.9, marketProbability: 0.51 },
  { side: 'UNDERDOG', market: 'ASIAN_HANDICAP', selection: 'AWAY', line: 2.25, odds: 1.95, marketProbability: 0.49 },
];
const answer = (summary: string, market = 'ข้อมูลตลาดใกล้เคียงกัน') => ({
  team_assessment_th: 'แคนาดาฟอร์มดีกว่า',
  match_outlook_th: 'เกมน่าจะเปิด',
  market_comparison_th: market,
  options_review: [{ option: 'UNDERDOG', supporting_evidence: ['กัวเตมาลาเสมอ 1-1'], counter_evidence: [], assessment: 'MODERATE' }],
  market: 'AH',
  side: 'UNDERDOG',
  main_line: 2.25,
  confidence: 'MEDIUM',
  supporting_evidence: [],
  counter_evidence: [],
  risk_factors: [],
  missing_data: [],
  summary_th: summary,
});

describe('locateViolations and retryFeedbackV21', () => {
  it('says which number, where, why and how to fix; and a banned word with the no-vig wording', () => {
    const raw = answer('นัดล่าสุดมี 5 ประตูและ xG รวม 4.37', 'ราคาไม่รวมค่ากำไรของตลาด');
    const v = locateViolations(raw, withAggregatesV21(input()), options);
    expect(v).toEqual([
      { kind: 'NUMBER_NOT_IN_INPUT', value: '4.37', field: 'summary_th', excerpt: expect.stringContaining('xG รวม 4.37') },
      { kind: 'BANNED_WORD', value: 'กำไร', field: 'market_comparison_th', excerpt: expect.stringContaining('ค่ากำไร') },
    ]);
    const msg = retryFeedbackV21(v);
    expect(msg).toContain('Number 4.37 in summary_th');
    expect(msg).toContain('this number is not in the input');
    expect(msg).toContain('ราคาที่ตัดค่าน้ำแล้ว');
    expect(msg).toContain('The match data has not changed');
  });

  it('a valid answer has no violation; the checks are exactly validateHybridOutput\'s', () => {
    const raw = answer('นัดล่าสุดมี 5 ประตูและ xG รวม 4.01');
    const agg = withAggregatesV21(input());
    expect(locateViolations(raw, agg, options)).toEqual([]);
    expect(validateHybridOutput(raw, agg, options).ok).toBe(true);
  });

  it('reports a non-text violation (a line that is not the option\'s) as OTHER', () => {
    const raw = { ...answer('สรุป'), main_line: 2.5 };
    expect(locateViolations(raw, withAggregatesV21(input()), options)).toEqual([{ kind: 'OTHER', value: 'main_line 2.5 is not the UNDERDOG line 2.25', field: null, excerpt: null }]);
  });
});

describe('createOpenAIHybridDeciderV21', () => {
  it('asks once with the match data; a retry sends the same data, the previous answer and the feedback', async () => {
    const seen: Array<Record<string, unknown>> = [];
    const f = (async (_u: unknown, init?: { body?: string }) => {
      seen.push(JSON.parse(init?.body ?? '{}'));
      const body = { id: 'r', object: 'response', model: 'gpt-test', status: 'completed', incomplete_details: null, output: [{ type: 'message', id: 'm', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: '{"a":1}', annotations: [] }] }], usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    const d = createOpenAIHybridDeciderV21({ apiKey: 'k', model: 'gpt-test', fetch: f });
    const data = { q: 1 };
    await d.decide(data);
    await d.retry(data, { side: 'X' }, 'FEEDBACK');
    expect(seen[0]).toMatchObject({ instructions: HYBRID_SYSTEM_PROMPT_V21, input: [{ role: 'user', content: 'Match data (JSON):\n{"q":1}' }] });
    expect(seen[1]!.input).toEqual([
      { role: 'user', content: 'Match data (JSON):\n{"q":1}' },
      { role: 'assistant', content: '{"side":"X"}' },
      { role: 'user', content: 'FEEDBACK' },
    ]);
  });
});

describe('v2.1.1', () => {
  it('every window sum and average has its match count, never the total count for a value some matches lack', () => {
    const t = withAggregatesV21(input()).home_team as Record<string, Record<string, unknown>>;
    // 3 matches with a score; xG for both sides in 2 of them
    expect(t.last_10).toMatchObject({ goals_matches: 3, xg_for_matches: 2, xg_against_matches: 2, xg_total_matches: 2 });
    expect(t.last_10!.xg_for_sum).toBe(2.91);
  });

  it('enforceCutoffV211: removes and names anything dated after the decision time; a clean input gets []', () => {
    const clean = { ...input(), prediction_timestamp_utc: '2026-11-16T07:00:00.000Z' };
    expect(enforceCutoffV211(clean).warnings).toEqual([]);
    expect((enforceCutoffV211(clean).input.data_quality as Record<string, unknown>).cutoff_warnings).toEqual([]);
    const leaky = structuredClone(clean) as Record<string, any>;
    leaky.home_team.recent_matches.unshift({ date_utc: '2026-11-17', venue: 'HOME', score_for_against: '9-0', xg_for: 5, xg_against: 0 });
    leaky.match_context = { head_to_head: { meetings: [{ date_utc: '2026-11-20', home: 'A', away: 'B', score: '1-0' }, { date_utc: '2025-01-01', home: 'A', away: 'B', score: '0-0' }] } };
    leaky.market.movement = { opening: { as_of_utc: '2026-11-10T00:00:00.000Z' }, now: { as_of_utc: '2026-11-16T08:00:00.000Z' } };
    leaky.api_football_prediction = { collected_at_utc: '2026-11-16T09:00:00.000Z', percent_home: 45 };
    const r = enforceCutoffV211(leaky);
    expect(r.warnings).toHaveLength(4);
    const out = r.input as Record<string, any>;
    expect(out.home_team.recent_matches).toHaveLength(3);
    expect(out.match_context.head_to_head.meetings).toHaveLength(1);
    expect(out.market.movement.now).toBeNull();
    expect(out.market.movement.opening).not.toBeNull();
    expect(out.api_football_prediction).toBeNull();
    // the totals are computed only from what passed
    const p = prepareHybridInputV211(leaky);
    expect(p.cutoffWarnings).toHaveLength(4);
    expect(((p.input.home_team as Record<string, any>).last_10 as Record<string, unknown>).goals_matches).toBe(3);
  });

  it('a match earlier on the decision day is not after the cut-off', () => {
    const x = { ...input(), prediction_timestamp_utc: '2026-11-13T20:00:00.000Z' };
    expect(enforceCutoffV211(x).warnings).toEqual([]);
  });

  it('averagesWithoutCount: an average next to a number needs its match count in the same item', () => {
    expect(averagesWithoutCount(answer('ยิงเฉลี่ย 2 ประตูต่อเกม'))).toEqual([{ field: 'summary_th', excerpt: expect.stringContaining('เฉลี่ย') }]);
    expect(averagesWithoutCount(answer('ยิงเฉลี่ย 2 ประตูใน 10 นัด'))).toEqual([]);
    expect(averagesWithoutCount(answer('xG รวมเฉลี่ย 3.04 จาก 4 นัดที่มีข้อมูล'))).toEqual([]);
    expect(averagesWithoutCount(answer('ฟอร์มโดยเฉลี่ยดีกว่า'))).toEqual([]); // no number: not a cited average
    expect(averagesWithoutCount(answer('ราคาที่ตัดค่าน้ำแล้ว 0.51'))).toEqual([]);
    // counts in Thai words, as the AI writes them (replay of 16 Nov: 119 of 120 first rejections were these)
    expect(averagesWithoutCount(answer('เมลเบิร์นยิงเฉลี่ย 1.6 ประตูในสิบเกม'))).toEqual([]);
    expect(averagesWithoutCount(answer('ทรอมโซมีประตูรวมเฉลี่ย 4.2 ในห้านัดหลัง'))).toEqual([]);
    expect(averagesWithoutCount(answer('xG รวมเฉลี่ย 2.31 มาจากเกมเดียวของแต่ละทีม'))).toEqual([]);
    // not a cited average value: the median price, a line before the word, the word alone
    expect(averagesWithoutCount(answer('Aberdeen ต่อ 0.5 (ราคาเฉลี่ย 2.05)'))).toEqual([]);
    expect(averagesWithoutCount(answer('เส้น 3.5 และค่าเฉลี่ยประตูย้อนหลังเพียงอย่างเดียวไม่พอ'))).toEqual([]);
    // still a miss: a value with no count
    expect(averagesWithoutCount(answer('xG เสียเฉลี่ยของ AZ ในเกมเยือนอยู่ที่ 1.71 ต่อเกม'))).toHaveLength(1);
  });

  it('validateHybridOutputV211 = the same guard plus the match-count rule', () => {
    const agg = withAggregatesV21(input());
    expect(validateHybridOutputV211(answer('ยิงเฉลี่ย 2 ประตูใน 3 นัด'), agg, options).ok).toBe(true);
    expect(validateHybridOutputV211(answer('ยิงเฉลี่ย 2 ประตู'), agg, options).violations).toEqual(['average without match count in summary_th']);
    expect(validateHybridOutputV211(answer('xG รวม 4.37'), agg, options).violations).toEqual(['number not in input: 4.37']);
    expect(locateViolations(answer('ยิงเฉลี่ย 2 ประตู'), agg, options, { averageCounts: true })).toEqual([{ kind: 'AVERAGE_WITHOUT_COUNT', value: 'average', field: 'summary_th', excerpt: expect.any(String) }]);
  });

  it('prompt v2.1.1 = v2.1 plus the owner\'s average rule verbatim', () => {
    expect(HYBRID_PROMPT_VERSION_V211).toBe('hybrid-ai-v2.1.1');
    expect(HYBRID_SYSTEM_PROMPT_V211).toContain(AVERAGE_COUNT_RULE_V211);
    expect(HYBRID_SYSTEM_PROMPT_V211).toContain(NO_CALCULATION_RULE_V21);
    expect(HYBRID_SYSTEM_PROMPT_V211).toContain('ราคาที่ตัดค่าน้ำแล้ว');
    expect(HYBRID_SYSTEM_PROMPT_V211).toContain(PLAIN_WORDS_RULE_V211);
    expect(HYBRID_SYSTEM_PROMPT_V21).not.toContain(PLAIN_WORDS_RULE_V211);
    expect(HYBRID_SYSTEM_PROMPT_V211.length).toBeGreaterThan(HYBRID_SYSTEM_PROMPT_V21.length);
  });
});

describe('v2.1.1 revision of 3 Dec 2026 (withComparisonV211)', () => {
  const vsMatch = (date: string, score: string, xgf: number, xga: number, line: number) => {
    const [gf, ga] = score.split('-').map(Number) as [number, number];
    return { ...match(date, 'HOME', score, xgf, xga), closing_handicap_line_for_team: line, goal_diff_vs_closing_line: Math.round((gf - ga + line) * 100) / 100, xg_diff_vs_closing_line: Math.round((xgf - xga + line) * 100) / 100 };
  };
  const vs = (matches: number, gd: number, xg: number) => ({ matches, goal_diff_vs_closing_line_avg: gd, xg_diff_vs_closing_line_avg: xg });
  const rich = (): Record<string, any> => {
    const x = input() as Record<string, any>;
    x.prediction_timestamp_utc = '2026-11-16T07:00:00.000Z';
    // home: one blow-out loss against the line drives the average, not the median
    x.home_team.recent_matches = [vsMatch('2026-11-13', '0-5', 0.4, 2.9, -0.5), vsMatch('2026-11-09', '2-1', 1.6, 1.1, -0.5), vsMatch('2026-11-05', '2-0', 1.9, 0.7, -0.75)];
    x.home_team.last_5 = { ...x.home_team.last_5, vs_closing_market: vs(3, -1.25, -0.65) };
    x.home_team.last_10 = { ...x.home_team.last_10, vs_closing_market: vs(3, -1.25, -0.65) };
    x.home_team.starters_workload = { regular_starters: 11, last_7_days: { matches: 2, matches_with_complete_minutes: 2 }, avg_minutes_last_7_days: 161 };
    x.away_team.recent_matches = [vsMatch('2026-11-13', '0-3', 0.5, 2.2, 0.75), vsMatch('2026-11-08', '1-2', 0.9, 1.3, 0.5)];
    x.away_team.last_5 = { ...x.away_team.last_5, vs_closing_market: vs(2, -1.38, -0.53) };
    x.away_team.last_10 = { ...x.away_team.last_10, vs_closing_market: vs(2, -1.38, -0.53) };
    x.away_team.starters_workload = { regular_starters: 10, last_7_days: { matches: 1, matches_with_complete_minutes: 1 }, avg_minutes_last_7_days: 88 };
    x.api_football_prediction = { collected_at_utc: '2026-11-16T06:00:00.000Z', percent_home: 63.7, predicted_winner: 'Canada' };
    x.data_quality.missing.push('no API-Football prediction stored');
    return x;
  };

  it('drops api_football_prediction (and its missing-data note) from what the AI sees', () => {
    const out = prepareHybridInputV211(rich()).input as Record<string, any>;
    expect('api_football_prediction' in out).toBe(false);
    expect(out.data_quality.missing).toEqual(['no xG for 1 recent matches']);
    expect(JSON.stringify(out)).not.toContain('api_football');
  });

  it('adds the median and beat/missed counts to each window vs_closing_market, keeping the averages', () => {
    const t = prepareHybridInputV211(rich()).input.home_team as Record<string, any>;
    // per match vs the line: -5.5, 0.5, 1.25
    expect(t.last_5.vs_closing_market).toEqual({
      matches: 3,
      goal_diff_vs_closing_line_avg: -1.25,
      xg_diff_vs_closing_line_avg: -0.65,
      goal_diff_vs_closing_line_median: 0.5,
      beat_closing_line: 2,
      missed_closing_line: 1,
      xg_matches: 3,
    });
    expect(t.last_10.vs_closing_market.goal_diff_vs_closing_line_median).toBe(0.5);
  });

  it('puts both teams\' vs_closing_market and 7-day workload side by side in comparison', () => {
    const c = prepareHybridInputV211(rich()).input.comparison as Record<string, any>;
    // away per match vs the line: -2.25, -0.5 -> median -1.375, rounded -1.37
    expect(c.last_5.vs_closing_market).toEqual({
      goal_diff_vs_closing_line_median: { home: 0.5, away: -1.37, gap_home_minus_away: 1.87, home_matches: 3, away_matches: 2 },
      xg_diff_vs_closing_line_avg: { home: -0.65, away: -0.53, gap_home_minus_away: -0.12, home_matches: 3, away_matches: 2 },
    });
    // the v2.1 comparison values stay
    expect(c.last_5.xg_for_avg).toBeDefined();
    expect(c.rest_days).toEqual({ home: 3.1, away: 2.6, gap_home_minus_away: 0.5 });
    expect(c.matches_last_7_days).toEqual({ home: 2, away: 1, gap_home_minus_away: 1 });
    expect(c.avg_starter_minutes_last_7_days).toEqual({
      home: 161,
      away: 88,
      gap_home_minus_away: 73,
      home_regular_starters: 11,
      away_regular_starters: 10,
      home_matches_with_complete_minutes: 2,
      away_matches_with_complete_minutes: 1,
    });
  });

  it('an input without v2.0 context gets no vs_closing_market or workload entries (nothing invented)', () => {
    const c = prepareHybridInputV211({ ...input(), prediction_timestamp_utc: '2026-11-16T07:00:00.000Z' }).input.comparison as Record<string, any>;
    expect(c.last_5.vs_closing_market).toBeUndefined();
    expect('matches_last_7_days' in c).toBe(false);
  });

  it('enforceCutoffV211 still runs first: a late match is not in the median, a late API prediction is warned and dropped', () => {
    const x = rich();
    x.home_team.recent_matches.unshift(vsMatch('2026-11-17', '9-0', 5, 0, -0.5));
    x.api_football_prediction.collected_at_utc = '2026-11-16T09:00:00.000Z';
    const p = prepareHybridInputV211(x);
    expect(p.cutoffWarnings).toEqual(['home_team: 1 recent matches dated after the decision time removed', 'api_football_prediction: collected after the decision time, removed']);
    expect((p.input.home_team as Record<string, any>).last_5.vs_closing_market.goal_diff_vs_closing_line_median).toBe(0.5);
    expect('api_football_prediction' in p.input).toBe(false);
    expect((p.input.data_quality as Record<string, unknown>).cutoff_warnings).toEqual(p.cutoffWarnings);
  });

  it('does not change the given input', () => {
    const before = rich();
    const copy = structuredClone(before);
    prepareHybridInputV211(before);
    expect(before).toEqual(copy);
  });

  it('the number guard accepts the new fields and still rejects a number not in the input', () => {
    const agg = prepareHybridInputV211(rich()).input;
    const ok = answer('ค่ากลางผลต่างประตูเทียบราคาตลาดก่อนเตะ 0.5 ใน 3 นัด ส่วนกัวเตมาลา -1.37 ใน 2 นัด ห่าง 1.87 และลงเล่น 2 นัดใน 7 วัน ตัวจริง 11 คนลงสนามรวม 161 นาทีต่อคน เทียบ 88 นาที ห่าง 73');
    expect(validateHybridOutputV211(ok, agg, options)).toMatchObject({ ok: true, violations: [] });
    expect(validateHybridOutputV211(answer('ค่ากลาง 0.62 ใน 3 นัด'), agg, options).violations).toEqual(['number not in input: 0.62']);
    // the API prediction's 63.7 is no longer in the input, so it cannot be quoted
    expect(validateHybridOutputV211(answer('สำนักข้อมูลให้เจ้าบ้าน 63.7'), agg, options).violations).toEqual(['number not in input: 63.7']);
  });

  it('prompt: no api_football_prediction guide, the comparison guide and both owner rules are in', () => {
    expect(HYBRID_SYSTEM_PROMPT).toContain('- api_football_prediction:');
    expect(HYBRID_SYSTEM_PROMPT_V211).not.toContain('api_football_prediction');
    expect(HYBRID_SYSTEM_PROMPT_V211).toContain(COMPARISON_GUIDE_V211);
    expect(HYBRID_SYSTEM_PROMPT_V211).toContain(SYMMETRIC_COMPARISON_RULE_V211);
    expect(HYBRID_SYSTEM_PROMPT_V211).toContain(MARKET_MOVEMENT_RULE_V211);
    const rulesAt = HYBRID_SYSTEM_PROMPT_V211.indexOf('\n\nOutput rules:\n');
    expect(HYBRID_SYSTEM_PROMPT_V211.indexOf(COMPARISON_GUIDE_V211)).toBeLessThan(rulesAt);
    expect(HYBRID_SYSTEM_PROMPT_V211.indexOf(MARKET_MOVEMENT_RULE_V211)).toBeGreaterThan(rulesAt);
    // v2.1 (dry-run record) is not touched
    expect(HYBRID_SYSTEM_PROMPT_V21).toContain('- api_football_prediction:');
  });
});
