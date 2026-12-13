/**
 * E2E (PGlite, all migrations): the daily pick run (ADR 0014) with a fake Hybrid AI.
 *  - decisions and DAILY rounds only from 14:00 to 16:00 Thai, for the pick day (14:00 → 14:00) only
 *  - a match already published (an EARLY round of the switch day) is never picked again; nothing inside 15 minutes
 *  - the featured-ai-v8 list (ADR 0032; ai-v6, ai-v5, ai-v4, ai-v3 and ai-v2 before it) waits for the run, is chosen once, confirmed at once, and never changes after
 * The clock (and PGlite's now()) is faked: 2027-01-05 is the pick day.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { HybridDecider, RankerResult } from '@fp/ai';
import { Repository, type JobContext } from '@fp/database';
import { ApiFootball, ApiFootballClient } from '@fp/football';
import { createLogger, type Env } from '@fp/shared';
import { createTestDb } from '../../../packages/database/test/helpers.js';
import { featuredOnceJob, formGap5, paperInputs } from '../src/featured-once-job.js';
import { FEATURED_AI_V7, FEATURED_AI_V9 } from '@fp/analysis';
import { hybridJob } from '../src/hybrid-job.js';
import { publishJob } from '../src/publish-job.js';

const thai = (s: string) => new Date(`${s}:00+07:00`);
const at = (s: string) => vi.setSystemTime(thai(s));

let db: Awaited<ReturnType<typeof createTestDb>>;
let ctx: JobContext;
const q = async <R = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<R>(sql, params)).rows;

// fixture, league, home team, Thai kick-off
const MATCHES: Array<[number, number, string, string]> = [
  [601, 39, 'Tonight FC', '2027-01-05T20:00'],
  [602, 140, 'Morning FC', '2027-01-06T07:30'], // tomorrow morning: same pick day
  [603, 39, 'Late FC', '2027-01-06T15:00'], // the next pick day
  [604, 135, 'Soon FC', '2027-01-05T14:30'], // inside 15 minutes of the run
  [605, 78, 'Early FC', '2027-01-05T23:00'], // published at EARLY before the switch
  [606, 61, 'Fog FC', '2027-01-05T21:00'], // the AI finds no pick
  [607, 39, 'Edge FC', '2027-01-06T14:00'], // 14:00 sharp: the next pick day, so the list does not wait for it
];

const answer = (over: Record<string, unknown> = {}) => ({
  team_assessment_th: 'ทีมเหย้าฟอร์มดีกว่า',
  match_outlook_th: 'ทีมเหย้าน่าจะคุมเกม',
  market_comparison_th: 'ตลาดให้ทีมเหย้าต่อ',
  options_review: [{ option: 'UNDERDOG', supporting_evidence: ['ทีมเยือนเสียประตูน้อย'], counter_evidence: ['ทีมเหย้ายิงได้ทุกนัด'], assessment: 'MODERATE' }],
  market: 'AH',
  side: 'UNDERDOG',
  main_line: 0.75,
  confidence: 'MEDIUM',
  supporting_evidence: ['ทีมเยือนเสียประตูน้อย'],
  counter_evidence: ['ทีมเหย้ายิงได้ทุกนัด'],
  risk_factors: [],
  missing_data: [],
  summary_th: 'ทีมเยือนรับได้แน่นกว่าที่ราคาสะท้อน',
  ...over,
});

function fakeDecider(): HybridDecider & { calls: string[] } {
  const d = {
    calls: [] as string[],
    async decide(input: Record<string, unknown>): Promise<RankerResult> {
      const home = (input.match as { home: string }).home;
      d.calls.push(home);
      // Tonight FC: two of its three answers give the underdog, one the favourite (2 of 3, featured-ai-v4 on)
      const split = home === 'Tonight FC' && d.calls.filter((h) => h === home).length % 3 === 0;
      // Morning FC: its first answer says LOW, the other two MEDIUM, so the pick is stored LEAN but most answers said
      // MEDIUM (the 2026-12-02 Liverpool case): left out by ai-v5, listed by ai-v6 (ADR 0029)
      const firstLow = home === 'Morning FC' && d.calls.filter((h) => h === home).length % 3 === 1;
      const output =
        home === 'Fog FC'
          ? answer({ market: 'NONE', side: 'NO_PICK', main_line: null, confidence: 'NONE', summary_th: 'หลักฐานยังไม่ชัดพอ' })
          : split
            ? answer({ side: 'FAVORITE', main_line: -0.75, summary_th: 'ทีมเหย้าคุมเกมได้ดีกว่าที่ราคาสะท้อน' })
            : firstLow
              ? answer({ confidence: 'LOW' })
              : answer();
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

const daily = { engine: 'hybrid' as const, schedule: 'daily' as const };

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
    TRACKED_LEAGUES: [39, 140, 135, 78, 61],
    SEASON: 2026,
    ODDS_MARKETS: ['MATCH_WINNER', 'ASIAN_HANDICAP', 'OVER_UNDER'],
    ODDS_BOOKMAKERS: [],
    LOG_LEVEL: 'error',
  };
  ctx = { env, db, repo: new Repository(db), client, api: new ApiFootball(client), log: createLogger('error') };

  await db.exec(`insert into leagues (id, name) values (39, 'EPL'), (140, 'La Liga'), (135, 'Serie A'), (78, 'Bundesliga'), (61, 'Ligue 1');
                 insert into bookmakers (id, name) values (1, 'B1'), (2, 'B2'), (3, 'B3');
                 insert into teams (id, name) values (999, 'Away FC');`);
  for (const [id, league, home, ko] of MATCHES) {
    await q(`insert into teams (id, name) values ($1, $2)`, [id, home]);
    await q(`insert into fixtures (id, league_id, season, kickoff_at, home_team_id, away_team_id, status_short) values ($1::int, $2, 2026, $3, $1::int, 999, 'NS')`, [id, league, thai(ko).toISOString()]);
    if (id !== 605) await odds(id);
  }
  // the switch day: 605 was published at the EARLY round (hourly schedule) in the morning
  await q(
    `insert into analysis_predictions (fixture_id, publish_round, kind, market, selection, line, odds_at_publish, market_probability, signal_strength, decision_rule_version)
     values (605, 'EARLY', 'SIGNAL', 'ASIAN_HANDICAP', 'HOME', -0.25, 1.95, 0.52, 'MEDIUM', 'hybrid-ai-v1')`,
  );
}, 60_000);

afterAll(async () => {
  vi.useRealTimers();
  await db?.close();
});

const published = async () =>
  new Map((await q<{ fixture_id: string; publish_round: string; kind: string; reason: string }>(`select fixture_id, publish_round, kind, reason from analysis_predictions order by fixture_id, published_at`)).map((r) => [Number(r.fixture_id), r]));

describe('daily pick run', () => {
  it('decides nothing before 14:00 Thai', async () => {
    at('2027-01-05T13:05');
    const d = fakeDecider();
    expect(await hybridJob(ctx, { ...daily, decider: d })).toBe(0);
    expect(await publishJob(ctx, daily)).toBe(0);
    expect(d.calls).toEqual([]);
  });

  it('the list waits while the run has matches left to decide', async () => {
    at('2027-01-05T14:10');
    expect(await featuredOnceJob(ctx)).toBe(0);
    expect(await q(`select 1 from featured_selections`)).toEqual([]);
  });

  it('at 14:00: every match of the pick day without a round gets one final DAILY round', async () => {
    at('2027-01-05T14:20');
    const d = fakeDecider();
    expect(await hybridJob(ctx, { ...daily, decider: d })).toBe(3);
    expect([...new Set(d.calls)].sort()).toEqual(['Fog FC', 'Morning FC', 'Tonight FC']);
    expect(await publishJob(ctx, daily)).toBe(3);
    const p = await published();
    expect(p.get(601)).toMatchObject({ publish_round: 'DAILY', kind: 'SIGNAL' });
    expect(p.get(601)!.reason.split('\n')[0]).toContain('(วิเคราะห์ก่อนเกม)');
    expect(p.get(602)).toMatchObject({ publish_round: 'DAILY', kind: 'SIGNAL' });
    expect(p.get(606)).toMatchObject({ publish_round: 'DAILY', kind: 'NO_CLEAR_SIGNAL' });
    expect(p.get(605)).toMatchObject({ publish_round: 'EARLY' }); // kept, not redone
    expect(p.has(603)).toBe(false); // next pick day
    expect(p.has(604)).toBe(false); // too close to kick-off
  });

  it('a later run of the same afternoon changes nothing', async () => {
    at('2027-01-05T15:20');
    const d = fakeDecider();
    expect(await hybridJob(ctx, { ...daily, decider: d })).toBe(0);
    expect(await publishJob(ctx, daily)).toBe(0);
    expect(d.calls).toEqual([]);
  });

  it('the list is chosen once from the picks, confirmed at once, and never changes', async () => {
    at('2027-01-05T15:25');
    expect(await featuredOnceJob(ctx)).toBeGreaterThan(0);
    const rows = await q<{ football_date: string; fixture_id: string; phase: string; rank: number | null; locked_at: string | null }>(
      `select football_date::text, fixture_id, phase, rank, locked_at from featured_selections where version = 'featured-ai-v8' order by fixture_id`,
    );
    expect(rows.every((r) => r.football_date === '2027-01-05' && r.locked_at !== null)).toBe(true);
    const by = new Map(rows.map((r) => [Number(r.fixture_id), r]));
    expect([601, 602, 605].map((f) => by.get(f)?.phase)).toEqual(['CONFIRMED', 'CONFIRMED', 'CONFIRMED']);
    expect(by.get(606)).toMatchObject({ phase: 'SKIPPED', rank: null }); // fog: published, not listed
    // all three are tier 2 (no last_5 matches in this database, lines outside the favourite zone) and big five: fewer data gaps
    // first (605 has no decision, so none), then the earlier kick-off, whatever the agreement (602 has 3 of 3, 601 has 2 of 3)
    expect([605, 601, 602].map((f) => by.get(f)!.rank)).toEqual([1, 2, 3]);
    // 602 is stored LEAN (its first answer said LOW) and listed all the same: ai-v8 lists every confidence
    expect((await q<{ signal_strength: string }>(`select signal_strength from analysis_predictions where fixture_id = 602`)).map((r) => r.signal_strength)).toEqual(['LEAN']);
    expect(rows.some((r) => r.phase === 'DROPPED' || r.phase === 'RESERVED')).toBe(false);

    at('2027-01-05T17:05');
    expect(await featuredOnceJob(ctx)).toBe(0);
    expect((await q(`select 1 from featured_selections where version = 'featured-ai-v8'`)).length).toBe(rows.length);
  });

  it('nothing after 16:00, and the next pick day starts at 14:00 the next day', async () => {
    at('2027-01-05T16:05');
    const d = fakeDecider();
    expect(await hybridJob(ctx, { ...daily, decider: d })).toBe(0);
    expect(d.calls).toEqual([]);

    at('2027-01-06T14:10');
    expect(await hybridJob(ctx, { ...daily, decider: d })).toBe(1);
    expect(await publishJob(ctx, daily)).toBe(1);
    expect((await published()).get(603)).toMatchObject({ publish_round: 'DAILY' });
  });

  it('the switch day: a pick day ai-v3 already listed gets no ai-v6 list (ADR 0015, 0018, 0028, 0029)', async () => {
    at('2027-01-06T14:30');
    // 603's DAILY decision was no pick (its odds are a day old by then): give it a newer listable pick
    await q(
      `insert into analysis_predictions (fixture_id, publish_round, kind, market, selection, line, odds_at_publish, market_probability, signal_strength, decision_rule_version)
       values (603, 'PREMATCH', 'SIGNAL', 'ASIAN_HANDICAP', 'AWAY', 0.75, 1.93, 0.5, 'MEDIUM', 'hybrid-ai-v1')`,
    );
    // not locked, so the control below may remove it (a locked row cannot be deleted)
    await q(`insert into featured_selections (football_date, version, fixture_id, league_id, phase, rank, first_reserved_at, first_rank)
             values ('2027-01-06', 'featured-ai-v3', 603, 39, 'RESERVED', 1, now(), 1)`);
    expect(await featuredOnceJob(ctx)).toBe(0);
    expect(await q(`select 1 from featured_selections where version = 'featured-ai-v8' and football_date = '2027-01-06'`)).toEqual([]);
    // a pick day ai-v4 already listed is left alone as well (the list is chosen once)
    await q(`delete from featured_selections where version = 'featured-ai-v3' and football_date = '2027-01-06'`);
    await q(`insert into featured_selections (football_date, version, fixture_id, league_id, phase, rank, first_reserved_at, first_rank)
             values ('2027-01-06', 'featured-ai-v4', 603, 39, 'RESERVED', 1, now(), 1)`);
    expect(await featuredOnceJob(ctx)).toBe(0);
    expect(await q(`select 1 from featured_selections where version = 'featured-ai-v8' and football_date = '2027-01-06'`)).toEqual([]);
    // and a pick day ai-v5 already listed (the switch day of ADR 0029)
    await q(`delete from featured_selections where version = 'featured-ai-v4' and football_date = '2027-01-06'`);
    await q(`insert into featured_selections (football_date, version, fixture_id, league_id, phase, rank, first_reserved_at, first_rank)
             values ('2027-01-06', 'featured-ai-v5', 603, 39, 'RESERVED', 1, now(), 1)`);
    expect(await featuredOnceJob(ctx)).toBe(0);
    expect(await q(`select 1 from featured_selections where version = 'featured-ai-v8' and football_date = '2027-01-06'`)).toEqual([]);
    // and a pick day ai-v6 already listed (the switch day of ADR 0032)
    await q(`delete from featured_selections where version = 'featured-ai-v5' and football_date = '2027-01-06'`);
    await q(`insert into featured_selections (football_date, version, fixture_id, league_id, phase, rank, first_reserved_at, first_rank)
             values ('2027-01-06', 'featured-ai-v6', 603, 39, 'RESERVED', 1, now(), 1)`);
    expect(await featuredOnceJob(ctx)).toBe(0);
    expect(await q(`select 1 from featured_selections where version = 'featured-ai-v8' and football_date = '2027-01-06'`)).toEqual([]);
    await q(`delete from featured_selections where version = 'featured-ai-v6' and football_date = '2027-01-06'`);
    await q(`insert into featured_selections (football_date, version, fixture_id, league_id, phase, rank, first_reserved_at, first_rank)
             values ('2027-01-06', 'featured-ai-v3', 603, 39, 'RESERVED', 1, now(), 1)`);

    // control: without the earlier version's list, the same run lists 603 under ai-v8; a shadow ai-v7 list of the same
    // day does not block it (ADR 0031)
    await q(`delete from featured_selections where version = 'featured-ai-v3' and football_date = '2027-01-06'`);
    await q(`insert into featured_selections (football_date, version, fixture_id, league_id, phase, rank, first_reserved_at, first_rank)
             values ('2027-01-06', 'featured-ai-v7', 603, 39, 'RESERVED', 1, now(), 1)`);
    expect(await featuredOnceJob(ctx)).toBeGreaterThan(0);
    expect(await q(`select fixture_id::int from featured_selections where version = 'featured-ai-v8' and football_date = '2027-01-06' and rank = 1`)).toEqual([{ fixture_id: 603 }]);
    await q(`delete from featured_selections where version = 'featured-ai-v7' and football_date = '2027-01-06'`);
  });

  it('featured-ai-v7 shadow (ADR 0031): chooses its own list after the visible one, never blocked by it; no form figures, no list', async () => {
    at('2027-01-06T14:40');
    // ai-v8 has listed 2027-01-06 (above); v7 still runs. 603's newest pick has no Hybrid AI decision, so no form gap: out
    expect(await featuredOnceJob(ctx, { config: FEATURED_AI_V7 })).toBe(0);
    expect(await q(`select 1 from featured_selections where version = 'featured-ai-v7'`)).toEqual([]);
    // the 2027-01-05 picks' decisions carry last_5 with no matches in this database: no figure, so none passes the gate
    const [r] = await q<{ n: number }>(`select count(*)::int n from hybrid_decisions where input->'home_team'->'last_5' is not null`);
    expect(r!.n).toBeGreaterThan(0);
  });

  it('featured-ai-v9 shadow (ADR 0034): chooses its own list after the visible one, never blocked by it nor blocking it', async () => {
    at('2027-01-06T14:45');
    const v8 = await q<{ fixture_id: number }>(`select fixture_id::int from featured_selections where version = 'featured-ai-v8' and football_date = '2027-01-06' and phase = 'CONFIRMED' order by rank`);
    expect(v8.length).toBeGreaterThan(0);
    // 603's pick has no Hybrid AI decision: no figure raises a flag and nothing makes it a trap, so v9 lists it beside ai-v8
    expect(await featuredOnceJob(ctx, { config: FEATURED_AI_V9 })).toBeGreaterThan(0);
    expect(await q(`select fixture_id::int from featured_selections where version = 'featured-ai-v9' and football_date = '2027-01-06' and rank = 1`)).toEqual([{ fixture_id: 603 }]);
    // chosen once: a second run changes nothing; the visible list is untouched
    expect(await featuredOnceJob(ctx, { config: FEATURED_AI_V9 })).toBe(0);
    expect(await q(`select fixture_id::int from featured_selections where version = 'featured-ai-v8' and football_date = '2027-01-06' and phase = 'CONFIRMED' order by rank`)).toEqual(v8);
  });

  it('featuredDayMatches carries the v9 figures from the decision input (ADR 0034)', async () => {
    const rows = await ctx.repo.featuredDayMatches([39, 140, 135, 78, 61], thai('2027-01-05T14:00').toISOString(), thai('2027-01-06T14:00').toISOString());
    const decided = rows.filter((r) => r.homeLast5 != null);
    expect(decided.length).toBeGreaterThan(0);
    for (const r of decided) {
      expect(r.cmpLast10).not.toBeNull(); // the comparison block the AI saw
      expect(typeof r.cmpLast10).toBe('object'); // empty here: the test database has no xG history
      const p = paperInputs(r);
      for (const v of Object.values(p)) expect(v === null || Number.isFinite(v)).toBe(true);
    }
  });

  it('paperInputs: the picked side first, from the decision input; unknown figures stay null', () => {
    const cmp = { xg_for_avg: { home: 1.8, away: 1.2 }, xg_against_avg: { home: 1.0, away: 1.4 } };
    const mv = (oh: number, nh: number, ol = -0.5, nl = -0.5) => ({ opening: { handicap_home_line: ol, handicap_home_probability_no_vig: oh }, now: { handicap_home_line: nl, handicap_home_probability_no_vig: nh } });
    const home = paperInputs({ selection: 'HOME', cmpLast10: cmp, tableRank: { home: 3, away: 12 }, eloHome: 0.64, movement: mv(0.5, 0.53) });
    expect(home.xgGap10).toBeCloseTo(0.8 - -0.2);
    expect([home.rankGap, home.eloPick]).toEqual([9, 0.64]);
    expect(home.marketMove).toBeCloseTo(0.03);
    const away = paperInputs({ selection: 'AWAY', cmpLast10: cmp, tableRank: { home: 3, away: 12 }, eloHome: 0.64, movement: mv(0.5, 0.53) });
    expect(away.xgGap10).toBeCloseTo(-1);
    expect(away.rankGap).toBe(-9);
    expect(away.eloPick).toBeCloseTo(0.36);
    expect(away.marketMove).toBeCloseTo(-0.03);
    expect(paperInputs({ selection: 'HOME', movement: mv(0.5, 0.6, -0.5, -0.75) }).marketMove).toBeNull(); // the line moved
    expect(paperInputs({ selection: 'HOME', cmpLast10: { xg_for_avg: { home: 1, away: null } }, tableRank: { home: null, away: 4 } })).toEqual({ xgGap10: null, rankGap: null, eloPick: null, marketMove: null });
    expect(paperInputs({ selection: 'OVER', eloHome: 0.6 })).toEqual({ xgGap10: null, rankGap: null, eloPick: null, marketMove: null });
  });

  it('formGap5: the picked side minus the opponent, from the input last 5', () => {
    const l5 = (w: number, d: number, m = 5) => ({ wins: w, draws: d, matches: m });
    expect(formGap5({ selection: 'HOME', homeLast5: l5(3, 1), awayLast5: l5(1, 1) })).toBeCloseTo(2 - 0.8);
    expect(formGap5({ selection: 'AWAY', homeLast5: l5(3, 1), awayLast5: l5(1, 1) })).toBeCloseTo(0.8 - 2);
    expect(formGap5({ selection: 'OVER', homeLast5: l5(3, 1), awayLast5: l5(1, 1) })).toBeNull();
    expect(formGap5({ selection: 'HOME', homeLast5: l5(0, 0, 0), awayLast5: l5(1, 1) })).toBeNull();
    expect(formGap5({ selection: 'HOME', homeLast5: null, awayLast5: l5(1, 1) })).toBeNull();
  });
});
