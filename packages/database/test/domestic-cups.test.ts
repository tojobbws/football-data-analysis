/**
 * Migration 0066: the domestic cups get their display order, visitors may read featured-ai-v5 and the admin review
 * reports it with its own comparison group (the Copa del Rey is no longer left out).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createTestDb, MIGRATIONS_DIR } from './helpers.js';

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

describe('0067 competition rules of the domestic cups', () => {
  const rule = async (league: number, stage: string) =>
    (await q<{ legs: number; extra_time: boolean; penalties: boolean; neutral_venue: boolean; note: string }>(`select legs, extra_time, penalties, neutral_venue, note from competition_rules where league_id = $1 and from_season = 2026 and stage = $2`, [league, stage]))[0];

  beforeAll(async () => {
    await db.exec(`insert into leagues (id, name) values (48, 'League Cup'), (143, 'Copa del Rey'), (45, 'FA Cup'), (137, 'Coppa Italia'), (81, 'DFB Pokal'), (66, 'Coupe de France') on conflict do nothing`);
    // the migration ran on an empty database (its join skipped every row): run its statement again now the leagues exist
    const file = readdirSync(MIGRATIONS_DIR).find((f) => f.includes('domestic_cup_rules'))!;
    await db.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    await db.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8')); // and again: it is safe to repeat
  });

  it('gives every cup a rule for each stage it has, once', async () => {
    const rows = await q<{ league_id: number; n: number }>(`select league_id::int, count(*)::int n from competition_rules where from_season = 2026 and league_id in (48, 143, 45, 137, 81, 66) group by 1 order by 1`);
    expect(rows).toEqual([{ league_id: 45, n: 7 }, { league_id: 48, n: 8 }, { league_id: 66, n: 7 }, { league_id: 81, n: 6 }, { league_id: 137, n: 7 }, { league_id: 143, n: 7 }]);
  });

  it('League Cup and Coppa Italia: no extra time until the semi-finals, which are two legs with extra time', async () => {
    for (const league of [48, 137]) {
      expect(await rule(league, 'QUARTER_FINAL')).toMatchObject({ legs: 1, extra_time: false, penalties: true, neutral_venue: false });
      expect(await rule(league, 'SEMI_FINAL')).toMatchObject({ legs: 2, extra_time: true, penalties: true });
    }
  });

  it('Copa del Rey semi-finals are two legs; the FA Cup, DFB-Pokal and Coupe de France have single matches to the final', async () => {
    expect(await rule(143, 'SEMI_FINAL')).toMatchObject({ legs: 2 });
    for (const league of [45, 81, 66]) {
      expect(await rule(league, 'SEMI_FINAL')).toMatchObject({ legs: 1, extra_time: true, penalties: true });
      expect(await rule(league, 'ROUND_OF_16')).toMatchObject({ legs: 1, neutral_venue: false });
    }
  });

  it('every final is a single match at a neutral venue, and each row says where its rule was read', async () => {
    for (const league of [48, 143, 45, 137, 81, 66]) expect(await rule(league, 'FINAL')).toMatchObject({ legs: 1, neutral_venue: true });
    const empty = await q(`select 1 from competition_rules where league_id in (48, 143, 45, 137, 81, 66) and (note is null or note = '')`);
    expect(empty).toEqual([]);
  });

  it('no domestic cup rule uses away goals', async () => {
    expect(await q(`select 1 from competition_rules where league_id in (48, 143, 45, 137, 81, 66) and away_goals`)).toEqual([]);
  });
});
