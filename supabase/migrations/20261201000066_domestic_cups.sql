-- =====================================================================
-- 0065 domestic cups (ADR 0027, ADR 0028; .scratch/domestic-cups)
--
--  * league_importance for the six domestic cups: display order only (never a pick or featured gate). The cups the
--    site did not track before this migration are given their league row by the first `sync:leagues`; the insert
--    below skips an id that has no league row yet, so run this migration again (or set it in /admin/registry) after
--    the first sync if a cup shows the default 30.
--  * featured-ai-v5: visitors may read its rows as they read featured-ai-v4's; fp_admin_review() reports it, its
--    comparison group leaves out the leagues ai-v5 leaves out (ai-v4's, without the Copa del Rey)
-- Rollback: supabase/rollbacks/0066_rollback.sql
-- =====================================================================

insert into league_importance (league_id, season, importance, note)
select l.id, 0, v.importance, 'domestic cup, 2026-12-01'
  from (values (45, 80), (143, 75), (137, 75), (81, 75), (66, 70), (48, 70)) v(id, importance)
  join leagues l on l.id = v.id
on conflict (league_id, season) do update set importance = excluded.importance, note = excluded.note, updated_at = now();

drop policy if exists featured_selections_public_read on featured_selections;
create policy featured_selections_public_read on featured_selections
  for select to anon, authenticated
  using (version in ('featured-v2', 'featured-ai-v1', 'featured-ai-v2', 'featured-ai-v3', 'featured-ai-v4', 'featured-ai-v5') and rank is not null and phase in ('RESERVED','CONFIRMED'));

create or replace function fp_admin_review() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  result jsonb;
begin
  if not fp_is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;

  with px as (
    select p.id, p.market, p.selection, p.publish_round, p.decision_rule_version, p.status, p.clv,
           p.model_probability, p.market_probability, f.league_id, f.kickoff_at,
           (p.status in ('WIN','HALF_WIN','LOSS','HALF_LOSS')) as decided,
           case p.status when 'WIN' then 1.0 when 'HALF_WIN' then 0.5 else 0.0 end as win_pts,
           fp_fair_weight(p.status) as fair_w
      from analysis_predictions p join fixtures f on f.id = p.fixture_id
     where p.kind = 'SIGNAL'
  ),
  versions as (
    select v.version, v.excluded,
           coalesce((select min(f.kickoff_at) from featured_selections fs join fixtures f on f.id = fs.fixture_id
                      where fs.version = v.version and fs.locked_at is not null), now()) as since
      from (values ('featured-v1', array[296, 5, 1129]), ('featured-v2', array[296, 5, 1129]), ('featured-ai-v1', array[296, 5, 1129]),
                   ('featured-ai-v2', array[296, 5, 1129]), ('featured-ai-v3', array[296, 1129, 536, 36, 7]),
                   ('featured-ai-v4', array[296, 1129, 536, 36, 7, 143]),
                   ('featured-ai-v5', array[296, 1129, 536, 36, 7])) v(version, excluded)
  ),
  grp as (
    -- the confirmed featured selections of each version ...
    select fs.version as label, px.decided, px.win_pts, px.fair_w, px.clv, fs.fair_probability as fair_p
      from featured_selections fs join px on px.id = fs.prediction_id
     where fs.phase = 'CONFIRMED'
    union all
    -- ... and all comparable picks of the same period, outside the version's excluded leagues: every Hybrid AI
    -- pick for the AI lists, every LINEUP pick for the rules lists
    select 'all:' || v.version, px.decided, px.win_pts, px.fair_w, px.clv, null
      from versions v join px on px.kickoff_at >= v.since
       and (case when v.version like 'featured-ai-%' then px.decision_rule_version = 'hybrid-ai-v1' else px.publish_round = 'LINEUP' end)
     where px.league_id <> all (v.excluded)
  ),
  side as (
    select label,
           count(*)::int as picks,
           count(*) filter (where decided)::int as settled,
           sum(win_pts) filter (where decided) / nullif(sum(fair_w) filter (where decided), 0) as fair_hit,
           coalesce(sum(fair_w) filter (where decided), 0) as fair_n,
           count(clv)::int as clv_n,
           avg(clv) as clv_mean,
           avg((clv > 0)::int) filter (where clv is not null) as beat_close,
           avg(fair_p) filter (where decided) as avg_fair_probability
      from grp group by label
  ),
  edge as (
    select case when model_probability - market_probability < 0.06 then '1) under 6'
                when model_probability - market_probability < 0.09 then '2) 6 to 9'
                when model_probability - market_probability < 0.12 then '3) 9 to 12'
                else '4) 12 and over' end as bucket,
           count(*)::int as settled,
           sum(win_pts) / nullif(sum(fair_w), 0) as fair_hit,
           avg(clv) as clv_mean
      from px where decided and market_probability is not null group by 1
  ),
  by_side as (
    select market, selection, count(*)::int as settled, sum(win_pts) / nullif(sum(fair_w), 0) as fair_hit,
           avg(model_probability - market_probability) as avg_edge
      from px where decided group by 1, 2
  ),
  by_rules as (
    select coalesce(decision_rule_version, '-') as rules, count(*)::int as picks,
           count(*) filter (where decided)::int as settled,
           sum(win_pts) filter (where decided) / nullif(sum(fair_w) filter (where decided), 0) as fair_hit
      from px group by 1
  ),
  days as (
    select fs.version, fs.football_date::text as day,
           count(*)::int as picks,
           count(*) filter (where px.status in ('WIN','HALF_WIN'))::int as won,
           count(*) filter (where px.status in ('LOSS','HALF_LOSS'))::int as lost,
           count(*) filter (where px.status in ('PUSH','VOID'))::int as push,
           count(*) filter (where px.status = 'PENDING')::int as pending
      from featured_selections fs left join px on px.id = fs.prediction_id
     where fs.phase = 'CONFIRMED' group by 1, 2
  )
  select jsonb_build_object(
           'sides', coalesce((select jsonb_object_agg(label, to_jsonb(side) - 'label') from side), '{}'::jsonb),
           'by_edge', coalesce((select jsonb_agg(to_jsonb(edge) order by bucket) from edge), '[]'::jsonb),
           'by_side', coalesce((select jsonb_agg(to_jsonb(by_side) order by market, selection) from by_side), '[]'::jsonb),
           'by_rules', coalesce((select jsonb_agg(to_jsonb(by_rules) order by rules) from by_rules), '[]'::jsonb),
           'days', coalesce((select jsonb_agg(to_jsonb(days) order by day desc, version) from days), '[]'::jsonb)
         )
    into result;
  return result;
end $$;
revoke all on function fp_admin_review() from public;
grant execute on function fp_admin_review() to authenticated;
