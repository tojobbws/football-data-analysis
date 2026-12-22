# Egyptian Premier League: tracked, with picks, eligible for the featured list

Status: accepted by the owner on 2026-12-22. Migration 0070 (display order only).

## Context

On pick day 22 Dec 2026 the daily run published one handicap pick (Thai League 1, which the featured list leaves out) and no คู่น่าจับตา list was made. The owner asked whether the Egyptian Premier League is covered. It was not: no league row, not in `TRACKED_LEAGUES`.

API-Football coverage, checked 22 Dec 2026 (league 233, season 2026, 21 Aug 2026 – 20 Feb 2027, 20 teams, 110 of 190 fixtures played):

| | |
|---|---|
| events, lineups, fixture statistics, player statistics | yes; the three matches of 16 Dec had full XIs, 18 statistic types and xG |
| standings, top scorers | yes |
| odds | yes; the three matches of 22 Dec had 5–6 bookmakers, 4–5 with Asian handicap, Pinnacle on all three |
| injuries | **no** |

## Decision

League 233 becomes a tracked competition, as any domestic league: shown on the site, analysed by the Hybrid AI, picks published, and eligible for the daily featured list. No shadow period.

- Every featured version picks from the tracked leagues minus its own excluded list; 233 is in none, so no new featured version is needed.
- `league_importance` 40 (display order only).
- Picks count everywhere, as any pick does (/performance, the v2.1.1 review).
- Thai name: อียิปต์ พรีเมียร์ลีก.

## Consequences

- No injury data: the match page and the AI input have no injury list for these matches; regular starters (ADR 0016) and the lineup are what the AI sees about absences.
- No history in the database before this: the past three seasons are backfilled (fixtures and details) so form, Elo and xG history exist before the first pick.
- The season ends on 20 Feb 2027 with 80 matches left, which points to a second phase (championship and relegation groups). Whether the API keeps it under league 233 or a new id is not known yet; check before the first phase ends.
- More API requests per day (one more league in the hourly and daily syncs).
