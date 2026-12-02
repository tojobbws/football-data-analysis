-- Rolls back 0068. fp_admin_review() goes back to the 0066 definition (re-run the function of
-- 20261201000066_domestic_cups.sql); featured-ai-v6 rows stay in the table, hidden from visitors.
drop policy if exists featured_selections_public_read on featured_selections;
create policy featured_selections_public_read on featured_selections
  for select to anon, authenticated
  using (version in ('featured-v2', 'featured-ai-v1', 'featured-ai-v2', 'featured-ai-v3', 'featured-ai-v4', 'featured-ai-v5') and rank is not null and phase in ('RESERVED','CONFIRMED'));
