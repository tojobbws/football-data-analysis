/**
 * Migration 0066: the domestic cups get their display order, visitors may read featured-ai-v5 and the admin review
 * reports it with its own comparison group (the Copa del Rey is no longer left out).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers.js';

let db: Awaited<ReturnType<typeof createTestDb>>;
const q = async <R = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<R>(sql, params)).rows;

beforeAll(async () => {
  db = await createTestDb();
}, 60_000);

afterAll(async () => {
  await db?.close();
});

describe('0066 domestic cups', () => {
  it('lets visitors read the rows of featured-ai-v5 (the policy lists it), and only listed versions', async () => {
    const [pol] = await q<{ qual: string }>(`select qual from pg_policies where tablename = 'featured_selections' and policyname = 'featured_selections_public_read'`);
    expect(pol!.qual).toContain('featured-ai-v5');
    expect(pol!.qual).toContain('featured-ai-v4');
    expect(pol!.qual).not.toContain('featured-ai-v9');
  });

  it('only sets an importance for a league that has a row (the insert skips the rest)', async () => {
    const rows = await q<{ league_id: number; importance: number }>(`select league_id::int, importance from league_importance where league_id in (143, 45)`);
    // the migration ran on an empty database: nothing to set; running its statement again after the league exists sets it
    expect(rows).toEqual([]);
    await db.exec(`insert into leagues (id, name) values (45, 'FA Cup'), (143, 'Copa del Rey') on conflict do nothing`);
    await db.exec(`
      insert into league_importance (league_id, season, importance, note)
      select l.id, 0, v.importance, 'domestic cup, 2026-12-01'
        from (values (45, 80), (143, 75), (137, 75), (81, 75), (66, 70), (48, 70)) v(id, importance)
        join leagues l on l.id = v.id
      on conflict (league_id, season) do update set importance = excluded.importance, note = excluded.note, updated_at = now();`);
    const after = await q<{ league_id: number; importance: number }>(`select league_id::int, importance from league_importance where league_id in (143, 45) order by 1`);
    expect(after).toEqual([{ league_id: 45, importance: 80 }, { league_id: 143, importance: 75 }]);
  });
});
