-- Rolls back 0066. fp_admin_review() goes back to the 0060 definition (re-run the function of
-- 20261113000060_featured_ai_v4.sql); featured-ai-v5 rows stay in the table, hidden from visitors. league_importance
-- keeps its values (display order only; reset them in /admin/registry).
drop policy if exists featured_selections_public_read on featured_selections;
create policy featured_selections_public_read on featured_selections
  for select to anon, authenticated
  using (version in ('featured-v2', 'featured-ai-v1', 'featured-ai-v2', 'featured-ai-v3', 'featured-ai-v4') and rank is not null and phase in ('RESERVED','CONFIRMED'));
