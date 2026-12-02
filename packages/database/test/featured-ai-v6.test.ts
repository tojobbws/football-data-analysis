/**
 * Migration 0068 (ADR 0029): visitors may read featured-ai-v6, and featuredDayMatches carries what the majority
 * confidence needs: how many answers on the decision's side stated HIGH, and MEDIUM or HIGH.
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

describe('0068 featured-ai-v6', () => {
  it('lets visitors read the rows of featured-ai-v6 and still of ai-v5', async () => {
    const [pol] = await q<{ qual: string }>(`select qual from pg_policies where tablename = 'featured_selections' and policyname = 'featured_selections_public_read'`);
    expect(pol!.qual).toContain('featured-ai-v6');
    expect(pol!.qual).toContain('featured-ai-v5');
  });

  it('the admin review reports ai-v6 with its own comparison group', async () => {
    const [fn] = await q<{ src: string }>(`select prosrc as src from pg_proc where proname = 'fp_admin_review'`);
    expect(fn!.src).toContain(`('featured-ai-v6', array[296, 1129, 536, 36, 7])`);
  });

  it('featuredDayMatches counts the answers on the side and their confidence (LOW, MEDIUM, MEDIUM: 2 MEDIUM, 0 HIGH)', async () => {
    await db.exec(`insert into leagues (id, name) values (39, 'EPL') on conflict do nothing;
                   insert into teams (id, name) values (1, 'Liverpool'), (2, 'Sunderland'), (3, 'Newcastle'), (4, 'Man Utd') on conflict do nothing;
                   insert into fixtures (id, league_id, season, kickoff_at, home_team_id, away_team_id, status_short) values
                     (1557493, 39, 2026, '2026-12-02T19:30:00Z', 1, 2, 'NS'), (1557495, 39, 2026, '2026-12-02T20:15:00Z', 3, 4, 'NS');`);
    for (const [fixture, votes] of [
      [1557493, [['FAVORITE', 'LOW'], ['FAVORITE', 'MEDIUM'], ['FAVORITE', 'MEDIUM']]],
      [1557495, [['FAVORITE', 'LOW'], ['FAVORITE', 'LOW'], ['UNDERDOG', 'HIGH']]],
    ] as const) {
      await q(
        `insert into hybrid_decisions (fixture_id, publish_round, engine_version, engine_mode, prompt_version, model, status, side, market, selection, line, kickoff_at, decided_at, input, input_hash, votes)
         values ($1, 'DAILY', 'hybrid-ai-v1', 'hybrid', 'hybrid-ai-v2.1.1', 'test', 'OK', 'FAVORITE', 'ASIAN_HANDICAP', 'HOME', -1.5, '2026-12-02T19:30:00Z', '2026-12-02T07:14:00Z', '{}'::jsonb, $3, $2::jsonb)`,
        [fixture, JSON.stringify(votes.map(([side, confidence]) => ({ status: 'OK', side, confidence, attempts: 1 }))), `h${fixture}`],
      );
      await q(
        `insert into analysis_predictions (fixture_id, publish_round, kind, market, selection, line, odds_at_publish, market_probability, signal_strength, decision_rule_version, published_at)
         values ($1, 'DAILY', 'SIGNAL', 'ASIAN_HANDICAP', 'HOME', -1.5, 1.9, 0.51, 'LEAN', 'hybrid-ai-v1', '2026-12-02T07:17:00Z')`,
        [fixture],
      );
    }
    const rows = await new Repository(db).featuredDayMatches([39], '2026-12-02T07:00:00Z', '2026-12-03T07:00:00Z');
    const by = new Map(rows.map((r) => [r.fixtureId, r]));
    expect(by.get(1557493)).toMatchObject({ voteAgree: 3, voteConfidence: { high: 0, mediumOrHigh: 2 } });
    // the UNDERDOG answer's HIGH is not on the decision's side, so it does not count
    expect(by.get(1557495)).toMatchObject({ voteAgree: 2, voteConfidence: { high: 0, mediumOrHigh: 0 } });
  });
});
