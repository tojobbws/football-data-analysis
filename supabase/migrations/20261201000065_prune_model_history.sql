-- =====================================================================
-- 0065 Prune model history (ADR 0002 update, owner 2026-12-01)
--
-- probability_predictions (1.24 GB, 2.8M rows) and analysis_candidates (0.73 GB, 1.07M rows) keep every hourly
-- model run of every line, but every reader uses only a few of them. Measured 2026-12-01: 85% of each table
-- belongs to matches that kicked off and is read by nothing.
--
-- Kept for a fixture that kicked off (everything of a fixture not kicked off yet stays):
--  * probability_predictions: per (model, market, selection, line), the last row computed before kickoff
--    (web_model_result_rows_mv, web_model_outlook_for, admin/market benchmarks, research) and the last row before
--    every publish (analysis_predictions.published_at) and every Hybrid AI decision (hybrid_decisions.decided_at),
--    so what the model said at pick time can still be replayed
--  * analysis_candidates: every candidate a published pick points to, and all candidates of the last run that
--    started before kickoff, of the latest run, of every run a pick was published from, and of the last run before
--    every publish and Hybrid AI decision
--
-- The two tables stay insert-only for everybody else: a DELETE passes only inside fp_prune_model_history(), which
-- sets fp.pruning for its own transaction. Immutability as a tamper-proof promise was dropped on 2026-10-19.
-- Rollback: supabase/rollbacks/0065_rollback.sql
-- =====================================================================

create or replace function fp_reject_change_unless_pruning() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' and current_setting('fp.pruning', true) = 'on' then
    return old;
  end if;
  raise exception '% on table % is not allowed (append-only / immutable)', tg_op, tg_table_name
    using errcode = 'P0001';
end $$;

drop trigger if exists probability_predictions_immutable on probability_predictions;
create trigger probability_predictions_immutable before update or delete on probability_predictions
  for each row execute function fp_reject_change_unless_pruning();

drop trigger if exists analysis_candidates_immutable on analysis_candidates;
create trigger analysis_candidates_immutable before update or delete on analysis_candidates
  for each row execute function fp_reject_change_unless_pruning();

-- Prunes the given fixtures; ones that have not kicked off are skipped. Returns the rows deleted from each table.
create or replace function fp_prune_model_history(p_fixture_ids bigint[])
returns table (probabilities_deleted bigint, candidates_deleted bigint)
language plpgsql as $$
declare
  v_pp bigint;
  v_ac bigint;
begin
  perform set_config('fp.pruning', 'on', true);

  create temporary table if not exists fp_prune_fx (id bigint primary key, kickoff_at timestamptz) on commit drop;
  create temporary table if not exists fp_prune_marks (fixture_id bigint, t timestamptz) on commit drop;
  truncate fp_prune_fx, fp_prune_marks;

  insert into fp_prune_fx
  select f.id, f.kickoff_at from fixtures f where f.id = any(p_fixture_ids) and f.kickoff_at <= now();

  -- the moments whose last snapshot is kept: kickoff, every publish, every Hybrid AI decision
  insert into fp_prune_marks
  select fx.id, fx.kickoff_at from fp_prune_fx fx
  union
  select p.fixture_id, p.published_at from analysis_predictions p join fp_prune_fx fx on fx.id = p.fixture_id
  union
  select h.fixture_id, h.decided_at from hybrid_decisions h join fp_prune_fx fx on fx.id = h.fixture_id;

  with keep as (
    select distinct on (m.fixture_id, m.t, p.model_version_id, p.market, p.selection, p.line) p.id
      from fp_prune_marks m
      join probability_predictions p on p.fixture_id = m.fixture_id and p.computed_at < m.t
     order by m.fixture_id, m.t, p.model_version_id, p.market, p.selection, p.line, p.computed_at desc
  ), gone as (
    delete from probability_predictions p
     using fp_prune_fx fx
     where p.fixture_id = fx.id
       and not exists (select 1 from keep k where k.id = p.id)
    returning 1
  )
  select count(*) into v_pp from gone;

  with keep_runs as (
    (select distinct on (m.fixture_id, m.t) r.id
       from fp_prune_marks m
       join analysis_runs r on r.fixture_id = m.fixture_id and r.started_at < m.t
      order by m.fixture_id, m.t, r.started_at desc, r.id desc)
    union
    (select distinct on (r.fixture_id) r.id
       from analysis_runs r join fp_prune_fx fx on fx.id = r.fixture_id
      order by r.fixture_id, r.started_at desc, r.id desc)
    union
    select p.run_id from analysis_predictions p join fp_prune_fx fx on fx.id = p.fixture_id where p.run_id is not null
  ), gone as (
    delete from analysis_candidates c
     using analysis_runs r, fp_prune_fx fx
     where c.run_id = r.id and r.fixture_id = fx.id
       and not exists (select 1 from keep_runs k where k.id = c.run_id)
       and not exists (select 1 from analysis_predictions p where p.candidate_id = c.id)
    returning 1
  )
  select count(*) into v_ac from gone;

  return query select v_pp, v_ac;
end $$;

revoke all on function fp_prune_model_history(bigint[]) from public, anon, authenticated;
