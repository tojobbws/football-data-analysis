/**
 * ADR 0033: a DAILY handicap choice on the picked side's line -0.75 or -1 that all three answers gave stays a shadow
 * decision (kept in hybrid_decisions, the round publishes a no-pick with FAV_LINE_SHADOW_SUMMARY_TH); 2 of 3, and the
 * lines -0.5 and -1.25, are published. Unit cases on hybridShadowReason, then one daily run end to end (PGlite, all
 * migrations, fake Hybrid AI, clock faked to the 2027-01-05 pick day).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { HybridDecider, RankerResult } from '@fp/ai';
import { Repository, type JobContext } from '@fp/database';
import { ApiFootball, ApiFootballClient } from '@fp/football';
import { createLogger, type Env } from '@fp/shared';
import { createTestDb } from '../../../packages/database/test/helpers.js';
import { hybridJob } from '../src/hybrid-job.js';
import { FAV_LINE_SHADOW_SUMMARY_TH, hybridShadowReason, OU_SHADOW_SUMMARY_TH, publishJob, shadowSummaryTh, voteAgreement } from '../src/publish-job.js';

describe('hybridShadowReason: favourite lines with all three answers (ADR 0033)', () => {
  const daily = (line: number, agree: number | null) => hybridShadowReason('ASIAN_HANDICAP', { round: 'DAILY', line, agree });

  it('keeps -0.75 and -1 with 3 of 3 as shadow', () => {
    expect(daily(-0.75, 3)).toBe('FAV_LINE_UNANIMOUS');
    expect(daily(-1, 3)).toBe('FAV_LINE_UNANIMOUS');
  });

  it('publishes -0.75 and -1 with 2 of 3, or without votes', () => {
    expect(daily(-0.75, 2)).toBeNull();
    expect(daily(-1, 2)).toBeNull();
    expect(daily(-0.75, null)).toBeNull();
  });

  it('publishes the neighbouring lines with 3 of 3', () => {
    expect(daily(-0.5, 3)).toBeNull();
    expect(daily(-1.25, 3)).toBeNull();
    expect(daily(0.75, 3)).toBeNull(); // the underdog side of the same line
  });

  it('reads DAILY rounds only, and leaves the Over/Under shadow as it was (ADR 0030)', () => {
    expect(hybridShadowReason('ASIAN_HANDICAP', { round: 'EARLY', line: -0.75, agree: 3 })).toBeNull();
    expect(hybridShadowReason('ASIAN_HANDICAP')).toBeNull();
    expect(hybridShadowReason('OVER_UNDER', { round: 'DAILY', line: 2.5, agree: 3 })).toBe('OVER_UNDER');
    expect(hybridShadowReason(null)).toBeNull();
  });

  it('counts the answers that gave the decision side', () => {
    expect(voteAgreement([{ side: 'FAVORITE' }, { side: 'FAVORITE' }, { side: 'FAVORITE' }], 'FAVORITE')).toBe(3);
    expect(voteAgreement([{ side: 'FAVORITE' }, { side: 'UNDERDOG' }, { side: 'FAVORITE' }], 'FAVORITE')).toBe(2);
    expect(voteAgreement(null, 'FAVORITE')).toBeNull();
    expect(voteAgreement([], 'FAVORITE')).toBeNull();
  });

  it('gives each reason its own neutral no-pick line', () => {
    expect(shadowSummaryTh('OVER_UNDER')).toBe(OU_SHADOW_SUMMARY_TH);
    expect(shadowSummaryTh('FAV_LINE_UNANIMOUS')).toBe(FAV_LINE_SHADOW_SUMMARY_TH);
    expect(FAV_LINE_SHADOW_SUMMARY_TH).not.toMatch(/หมอก|ทีเด็ด|แทง|ชัวร์|การันตี/);
  });
});

// ------------------------------------------------------------------ end to end: one daily run
const thai = (s: string) => new Date(`${s}:00+07:00`);
const at = (s: string) => vi.setSystemTime(thai(s));
let db: Awaited<ReturnType<typeof createTestDb>>;
let ctx: JobContext;
const q = async <R = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<R>(sql, params)).rows;

const answer = (over: Record<string, unknown> = {}) => ({
  team_assessment_th: 'ทีมเหย้าฟอร์มดีกว่า',
  match_outlook_th: 'ทีมเหย้าน่าจะคุมเกม',
  market_comparison_th: 'ตลาดให้ทีมเหย้าต่อ',
  options_review: [{ option: 'FAVORITE', supporting_evidence: ['ทีมเหย้ายิงได้ทุกนัด'], counter_evidence: ['ทีมเยือนเสียประตูน้อย'], assessment: 'MODERATE' }],
  market: 'AH',
  side: 'FAVORITE',
  main_line: -0.75,
  confidence: 'MEDIUM',
  supporting_evidence: ['ทีมเหย้ายิงได้ทุกนัด'],
  counter_evidence: ['ทีมเยือนเสียประตูน้อย'],
  risk_factors: [],
  missing_data: [],
  summary_th: 'ทีมเหย้าเหนือกว่าชัดและน่าจะชนะขาด',
  ...over,
});

// Unanimous FC: all three answers give the favourite; Split FC: the third answer gives the underdog (2 of 3)
function fakeDecider(): HybridDecider & { calls: string[] } {
  const d = {
    calls: [] as string[],
    async decide(input: Record<string, unknown>): Promise<RankerResult> {
      const home = (input.match as { home: string }).home;
      d.calls.push(home);
      const n = d.calls.filter((h) => h === home).length;
      const output = home === 'Split FC' && n % 3 === 0 ? answer({ side: 'UNDERDOG', main_line: 0.75, summary_th: 'ทีมเยือนรับได้แน่น' }) : answer();
      return { output, model: 'gpt-test', stopReason: 'stop', refusal: null, usage: { input_tokens: 100, output_tokens: 50 } };
    },
  };
  return d;
}

async function odds(fixture: number) {
  const t = thai('2027-01-05T13:30').toISOString();
  for (const bk of [1, 2, 3])
    for (const [market, bet, sel, line, home, raw, o] of [
      ['ASIAN_HANDICAP', 4, 'HOME', -0.75, -0.75, 'Home -0.75', 1.95],
      ['ASIAN_HANDICAP', 4, 'AWAY', 0.75, -0.75, 'Away +0.75', 1.93],
      ['OVER_UNDER', 5, 'OVER', 2.5, null, 'Over 2.5', 1.9],
      ['OVER_UNDER', 5, 'UNDER', 2.5, null, 'Under 2.5', 1.95],
    ] as const)
      await q(
        `insert into odds_history (fixture_id, bookmaker_id, market, api_bet_id, api_bet_name, selection, line, home_line, raw_value, odds, source_updated_at)
         values ($1, $2, $3, $4, 'x', $5, $6, $7, $8, $9, $10)`,
        [fixture, bk, market, bet, sel, line, home, raw, o, t],
      );
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  at('2027-01-05T09:00');
  db = await createTestDb();
  const client = new ApiFootballClient({ apiKey: 'test', fetchImpl: (async () => new Response('{}')) as unknown as typeof fetch });
  const env: Env = {
    API_FOOTBALL_KEY: 'test',
    API_FOOTBALL_BASE_URL: 'https://v3.football.api-sports.io',
    API_FOOTBALL_RPM: 1000,
    DATABASE_URL: 'pglite',
    TRACKED_LEAGUES: [39],
    SEASON: 2026,
    ODDS_MARKETS: ['MATCH_WINNER', 'ASIAN_HANDICAP', 'OVER_UNDER'],
    ODDS_BOOKMAKERS: [],
    LOG_LEVEL: 'error',
  };
  ctx = { env, db, repo: new Repository(db), client, api: new ApiFootball(client), log: createLogger('error') };
  await db.exec(`insert into leagues (id, name) values (39, 'EPL');
                 insert into bookmakers (id, name) values (1, 'B1'), (2, 'B2'), (3, 'B3');
                 insert into teams (id, name) values (999, 'Away FC'), (701, 'Unanimous FC'), (702, 'Split FC');`);
  for (const id of [701, 702]) {
    await q(`insert into fixtures (id, league_id, season, kickoff_at, home_team_id, away_team_id, status_short) values ($1::int, 39, 2026, $2, $1::int, 999, 'NS')`, [id, thai('2027-01-05T21:00').toISOString()]);
    await odds(id);
  }
}, 60_000);

afterAll(async () => {
  vi.useRealTimers();
  await db?.close();
});

describe('daily run with the favourite-line shadow (ADR 0033)', () => {
  it('keeps the 3-of-3 -0.75 choice as shadow and publishes the 2-of-3 one', async () => {
    at('2027-01-05T14:20');
    const d = fakeDecider();
    expect(await hybridJob(ctx, { engine: 'hybrid', schedule: 'daily', decider: d })).toBe(2);

    const decisions = await q<{ fixture_id: string; side: string; market: string; line: string }>(
      `select fixture_id, side, market, line from hybrid_decisions where status = 'OK' and publish_round = 'DAILY' order by fixture_id`,
    );
    expect(decisions.map((r) => [Number(r.fixture_id), r.side, r.market, Number(r.line)])).toEqual([
      [701, 'FAVORITE', 'ASIAN_HANDICAP', -0.75],
      [702, 'FAVORITE', 'ASIAN_HANDICAP', -0.75],
    ]);

    expect(await publishJob(ctx, { engine: 'hybrid', schedule: 'daily' })).toBe(2);
    const p = new Map(
      (await q<{ fixture_id: string; kind: string; market: string | null; line: string | null; reason: string }>(`select fixture_id, kind, market, line, reason from analysis_predictions`)).map((r) => [Number(r.fixture_id), r]),
    );
    // 3 of 3: no pick on the site, the decision stays in hybrid_decisions for the review
    expect(p.get(701)).toMatchObject({ kind: 'NO_CLEAR_SIGNAL', market: null, line: null });
    expect(p.get(701)!.reason).toContain(FAV_LINE_SHADOW_SUMMARY_TH);
    expect(p.get(701)!.reason).not.toContain('น่าจะชนะขาด');
    // 2 of 3: published as before
    expect(p.get(702)).toMatchObject({ kind: 'SIGNAL', market: 'ASIAN_HANDICAP' });
    expect(Number(p.get(702)!.line)).toBe(-0.75);
    expect(p.get(702)!.reason).not.toContain(FAV_LINE_SHADOW_SUMMARY_TH);
  });
});
