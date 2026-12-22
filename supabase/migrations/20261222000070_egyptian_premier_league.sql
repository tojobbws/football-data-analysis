-- =====================================================================
-- 0070 Egyptian Premier League (ADR 0035)
--
--  * league_importance for league 233: display order only (never a pick or featured gate), 40 = just under the
--    Championship / J1 / MLS (45). The league row comes from the first `sync:leagues` with 233 in TRACKED_LEAGUES;
--    the insert skips the id while that row is missing, so run the sync first (or set it in /admin/registry).
--  * No featured change: every featured version picks from the tracked leagues minus its excluded list, and 233 is
--    in no excluded list, so it is featured-eligible as soon as it is tracked.
-- Rollback: supabase/rollbacks/0070_rollback.sql
-- =====================================================================

insert into league_importance (league_id, season, importance, note)
select l.id, 0, 40, 'Egyptian Premier League, 2026-12-22'
  from leagues l
 where l.id = 233
on conflict (league_id, season) do update set importance = excluded.importance, note = excluded.note, updated_at = now();
