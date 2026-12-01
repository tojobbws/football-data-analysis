/**
 * Migration 0065: model history of a match that kicked off keeps only what a reader uses: the last probability
 * snapshot before kickoff and before every publish / Hybrid AI decision, and the candidate runs behind them.
 * The site's model results read the same before and after; nothing else may delete.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Repository } from '../src/repository.js';
import { createTestDb } from './helpers.js';

let db: Awaited<ReturnType<typeof createTestDb>>;
const q = async <R = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<R>(sql, params)).rows;
const at = (base: Date, ms: number) => new Date(base.getTime() + ms).toISOString();
const H = 3_600_000;

let P: Date; // publish time of the pick on fixture 1
const run: Record<string, string> = {};

async function probs(fixture: number, t: string, home: number) {
  for (const [sel, p] of [['HOME', home], ['DRAW', 0.3], ['AWAY', 0.7 - home]] as const)
    await q(`insert into probability_predictions (fixture_id, model_version_id, computed_at, market, selection, line, probability) values ($1, 'dixon-coles-v0.2', $2, 'MATCH_WINNER', $3, null, $4)`, [fixture, t, sel, p]);
  await q(`insert into probability_predictions (fixture_id, model_version_id, computed_at, market, selection, line, probability) values ($1, 'dixon-coles-v0.2', $2, 'OVER_UNDER', 'OVER', 2.5, $3)`, [fixture, t, home]);
}

async function addRun(name: string, fixture: number, t: string) {
  const [r] = await q<{ id: string }>(`insert into analysis_runs (fixture_id, outcome, started_at) values ($1, 'SIGNAL', $2) returning id`, [fixture, t]);
  run[name] = r!.id;
  for (const line of [0, 0.5])
    await q(`insert into analysis_candidates (run_id, fixture_id, market, selection, line, odds, model_probability, market_probability, rank) values ($1, $2, 'ASIAN_HANDICAP', 'HOME', $3, 1.9, 0.55, 0.5, 1)`, [r!.id, fixture, line]);
}

const probTimes = async (fixture: number) =>
  (await q<{ t: Date }>(`select distinct computed_at t from probability_predictions where fixture_id = $1 order by 1`, [fixture])).map((r) => new Date(r.t).toISOString());
const runsLeft = async (fixture: number) =>
  (await q<{ run_id: string }>(`select distinct c.run_id from analysis_candidates c join analysis_runs r on r.id = c.run_id where r.fixture_id = $1`, [fixture])).map((r) => r.run_id).sort();

beforeAll(async () => {
  db = await createTestDb();
  await db.exec(`
    insert into leagues (id, name) values (39, 'Premier League');
    insert into teams (id, name, slug) values (40, 'A', 'a-40'), (42, 'B', 'b-42');
    insert into model_versions (id) values ('dixon-coles-v0.2');
    insert into fixtures (id, league_id, season, kickoff_at, home_team_id, away_team_id, status_short, slug) values
      (1, 39, 2026, now() + interval '1 hour', 40, 42, 'NS', 'm1'),
      (2, 39, 2026, now() + interval '1 day', 40, 42, 'NS', 'm2');`);
  const now = new Date();
  // runs before the pick: R0 nothing reads, R1 the pick came from, R2 the last one before the pick
  await addRun('R0', 1, at(now, -3 * H));
  await addRun('R1', 1, at(now, -2 * H));
  await addRun('R2', 1, at(now, -1 * H));
  await q(`insert into hybrid_decisions (fixture_id, publish_round, engine_mode, engine_version, prompt_version, input, input_hash, status)
           values (1, 'PREMATCH', 'shadow', 'hybrid-ai-v1', 'test', '{}', 'x', 'ERROR')`);
  const [cand] = await q<{ id: string }>(`select id from analysis_candidates where run_id = $1 order by id limit 1`, [run.R1]);
  const [pick] = await q<{ published_at: Date }>(
    `insert into analysis_predictions (fixture_id, publish_round, kind, market, selection, line, model_probability, market_probability, decision_rule_version, run_id, candidate_id)
     values (1, 'PREMATCH', 'SIGNAL', 'ASIAN_HANDICAP', 'HOME', 0, 0.55, 0.5, 'rules-v0.6', $1, $2) returning published_at`,
    [run.R1, cand!.id],
  );
  P = new Date(pick!.published_at);
  // snapshots: two old ones, the last before the pick, one between pick and kickoff, the last before kickoff
  for (const [ms, home] of [[-2 * H, 0.2], [-1.5 * H, 0.25], [-1 * H, 0.3], [300, 0.35], [600, 0.4]] as const) await probs(1, at(P, ms), home);
  // runs between the pick and kickoff, and one after kickoff (the latest run)
  await addRun('R3', 1, at(P, 300));
  await addRun('R4', 1, at(P, 600));
  await new Promise((r) => setTimeout(r, 1200));
  await q(`update fixtures set kickoff_at = $1, status_short = 'FT', goals_home = 2, goals_away = 0, ft_home = 2, ft_away = 0 where id = 1`, [at(P, 1000)]);
  await addRun('R5', 1, at(P, 2 * H));
  // fixture 2 has not kicked off: everything stays
  await probs(2, at(now, -2 * H), 0.4);
  await probs(2, at(now, -1 * H), 0.45);
  await addRun('F2a', 2, at(now, -2 * H));
  await addRun('F2b', 2, at(now, -1 * H));
}, 60_000);

afterAll(async () => {
  await db?.close();
});

describe('fp_prune_model_history (0065)', () => {
  it('still refuses a plain delete or update', async () => {
    await expect(q(`delete from probability_predictions where fixture_id = 1`)).rejects.toThrow(/not allowed/);
    await expect(q(`delete from analysis_candidates where fixture_id = 1`)).rejects.toThrow(/not allowed/);
    await expect(q(`update probability_predictions set probability = 0.9`)).rejects.toThrow(/not allowed/);
  });

  it('leaves a fixture that has not kicked off alone', async () => {
    const [r] = await q<{ probabilities_deleted: number; candidates_deleted: number }>(`select * from fp_prune_model_history(array[2]::bigint[])`);
    expect(Number(r!.probabilities_deleted)).toBe(0);
    expect(Number(r!.candidates_deleted)).toBe(0);
    expect(await probTimes(2)).toHaveLength(2);
  });

  it('keeps what readers use and the site reads the same numbers', async () => {
    await q('select fp_refresh_web_results()');
    const before = await q(`select * from web_model_result_rows where fixture_id = 1`);
    expect(before).toHaveLength(1);

    const res = await new Repository(db).pruneModelHistory(3650);
    expect(res.fixtures).toBe(1); // fixture 2 is not in the window: it has not kicked off
    // 5 snapshots x 4 rows: the two old ones and the one between pick and kickoff go
    expect(res.probabilities).toBe(12);
    // R0 and R3: 2 candidates each
    expect(res.candidates).toBe(4);

    expect(await probTimes(1)).toEqual([at(P, -1 * H), at(P, 600)]);
    expect(await runsLeft(1)).toEqual([run.R1, run.R2, run.R4, run.R5].sort());
    expect(await probTimes(2)).toHaveLength(2);
    expect(await runsLeft(2)).toHaveLength(2);

    await q('select fp_refresh_web_results()');
    expect(await q(`select * from web_model_result_rows where fixture_id = 1`)).toEqual(before);
  });

  it('is idempotent', async () => {
    const res = await new Repository(db).pruneModelHistory(3650);
    expect(res).toMatchObject({ probabilities: 0, candidates: 0 });
  });

  it('cannot be called by the site', async () => {
    await db.exec('set role anon');
    try {
      await expect(q(`select * from fp_prune_model_history(array[1]::bigint[])`)).rejects.toThrow();
    } finally {
      await db.exec('reset role');
    }
  });
});
