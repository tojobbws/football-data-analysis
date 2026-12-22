-- Rolls back 0070. Stopping the league itself means taking 233 out of TRACKED_LEAGUES (GitHub variable and
-- workers/live-score wrangler) and WEB_LEAGUES; its fixtures and picks stay in the tables as a record.
delete from league_importance where league_id = 233 and season = 0;
