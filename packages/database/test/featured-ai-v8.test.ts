/**
 * Migration 0069 (ADR 0032): visitors may read featured-ai-v8, the admin review reports it, and featuredDayMatches
 * no longer returns a VOID pick or one published more than 2 days before the pick day (the 3 Dec 2026 Al Shabab and
 * Al-Hilal picks, written on 20 Nov for matches that were moved).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Repository } from '../src/index.js';
import { createTestDb } from './helpers.js';

let db: Awaited<ReturnType<typeof createTestDb>>;
const q = async <R = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<R>(sql, params)).rows;

beforeAll(async () => {
  db = await createTestDb();
}, 60_000);

afterAll(async () => {
  await db?.close();
});

describe('0069 featured-ai-v8', () => {
  it('lets visitors read featured-ai-v8 and still ai-v6, but not the v7 shadow', async () => {
    const [pol] = await q<{ qual: string }>(`select qual from pg_policies where tablename = 'featured_selections' and policyname = 'featured_selections_public_read'`);
    expect(pol!.qual).toContain('featured-ai-v8');
    expect(pol!.qual).toContain('featured-ai-v6');
    expect(pol!.qual).not.toContain('featured-ai-v7');
  });

  it('the admin review reports ai-v8 with its own comparison group and still ai-v6', async () => {
    const [fn] = await q<{ src: string }>(`select prosrc as src from pg_proc where proname = 'fp_admin_review'`);
    expect(fn!.src).toContain(`('featured-ai-v8', array[296, 1129, 536, 36, 7])`);
    expect(fn!.src).toContain(`('featured-ai-v6', array[296, 1129, 536, 36, 7])`);
  });

  it('featuredDayMatches leaves out a VOID pick and a pick written for another kick-off, and finds the fresh pick of the same match', async () => {
    // a prediction keeps the kick-off it was published with (published_at is the DB clock, no backdating), so a moved match shows as a kick-off change
    const day = 86_400_000, now = Date.now(), iso = (ms: number) => new Date(ms).toISOString();
    const kick = now + 5 * day;
    await db.exec(`insert into leagues (id, name) values (307, 'Saudi Pro League') on conflict do nothing;
                   insert into teams (id, name) values (11, 'A'), (12, 'B'), (13, 'C'), (14, 'D'), (15, 'E'), (16, 'F'), (17, 'G'), (18, 'H') on conflict do nothing;
                   insert into fixtures (id, league_id, season, kickoff_at, home_team_id, away_team_id, status_short) values
                     (9001, 307, 2026, '${iso(kick)}', 11, 12, 'NS'),
                     (9002, 307, 2026, '${iso(kick + 1000)}', 13, 14, 'NS'),
                     (9003, 307, 2026, '${iso(kick + 2000)}', 15, 16, 'NS'),
                     (9004, 307, 2026, '${iso(kick + 3000)}', 17, 18, 'NS');`);
    const insert = async (fixture: number, round: string) =>
      (await q<{ id: number }>(
        `insert into analysis_predictions (fixture_id, publish_round, kind, market, selection, line, odds_at_publish, market_probability, signal_strength, decision_rule_version)
         values ($1, $2, 'SIGNAL', 'ASIAN_HANDICAP', 'HOME', 0.25, 1.9, 0.51, 'LEAN', 'hybrid-ai-v1') returning id`,
        [fixture, round],
      ))[0]!.id;
    const voided = async (id: number) => void (await q(`update analysis_predictions set status = 'VOID' where id = $1`, [id]));
    const moved = async (fixture: number, ms: number) => void (await q(`update fixtures set kickoff_at = kickoff_at + ($2 || ' milliseconds')::interval where id = $1`, [fixture, ms]));
    await voided(await insert(9001, 'DAILY')); // voided
    const current = await insert(9002, 'DAILY');
    await moved(9002, 3_600_000); // an hour later: still the same pick
    await insert(9003, 'LINEUP'); // LINEUP wins the order, were it not for the move
    await moved(9003, 3 * day); // published for the 5th day, the match is now on the 8th
    const fresh = await insert(9003, 'DAILY'); // the run after the move writes a pick for the new kick-off
    await insert(9004, 'DAILY');
    await moved(9004, 3 * day); // moved, not yet analysed again

    const repo = new Repository(db);
    const rows = await repo.featuredDayMatches([307], iso(now), iso(now + 9 * day));
    const by = new Map(rows.map((r) => [r.fixtureId, r]));
    expect(by.get(9001)!.predictionId).toBeNull(); // VOID: no candidate
    expect(by.get(9002)!.predictionId).toBe(current);
    expect(by.get(9003)!.predictionId).toBe(fresh); // the pick for the new date, not the stale LINEUP one
    expect(by.get(9004)!.predictionId).toBeNull(); // a pick for another date is not today's analysis
  });
});
