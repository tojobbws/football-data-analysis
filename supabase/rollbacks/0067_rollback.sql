-- Rolls back 0067: the domestic cups have no rules again (the AI input shows no venue flag or tie situation for them).
delete from competition_rules where league_id in (48, 143, 45, 137, 81, 66) and from_season = 2026;
