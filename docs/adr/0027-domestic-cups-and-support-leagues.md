# Domestic cups are tracked competitions; their lower divisions are support leagues for analysis only

Status: accepted by the owner on 2026-12-01. Plan: `.scratch/domestic-cups/`.

## Context

Only two domestic cups were tracked: the League Cup and the Copa del Rey. The FA Cup, Coppa Italia, DFB-Pokal and Coupe de France were missing. Cup ties often pair a top club with one from a league we do not track. For those leagues `sync:support` kept scores only, so the Hybrid AI met clubs such as Numancia (Segunda RFEF) with no xG, no table position and no lineups. Those fixtures were also reachable by URL on the site.

## Decision

- **Six domestic cups are tracked competitions:** League Cup, FA Cup, Copa del Rey, Coppa Italia, DFB-Pokal and Coupe de France.
  - Each is shown on the site, analysed, and can get a published pick, like any league.
  - There is no shadow period.
  - Their picks count in every measure, the v2.1.1 review and H1–H3 included.
- **A missing input never blocks a pick.** When a side lacks xG, the Hybrid AI still decides; the input names the gap (CONTEXT.md: Data coverage).
- **Support leagues are kept for analysis only.** They are the leagues of cup clubs (domestic and UEFA) that we do not track.
  - For each club with a tracked cup match within 4 days: its last 10 matches in any competition with details (statistics where covered, events, lineups) and its league table. No odds, no injuries.
  - Whole-league scores for the cross-league model, down to National League North/South (England), National 3 (France), Regionalliga (Germany), Serie C (Italy), and the existing 27 Spanish leagues.
  - Their tables and matches are never shown to fans. A match page outside the web's competitions answers 404, and form and head-to-head rows from them are plain text.
- **Each domestic cup has its own rules per stage** (legs, extra time, penalties). The qualification probability stays UEFA-only.

## Considered options

- **Track the lower divisions too:** rejected. The site would fill with leagues fans do not follow, and they would get picks.
- **Fetch every support league in full:** rejected. Spain alone has 27 support leagues; fetching only the clubs still in a cup costs far fewer requests.
- **Force NO_PICK when a side has no xG, or keep such ties off the featured list:** rejected by the owner. Wording cannot set thresholds, and nothing yet shows these picks are worse.
- **Shadow the new cups first:** rejected by the owner, who wanted them live for the DFB-Pokal round of 16 on 2–3 December.

## Consequences

- More API requests for `sync`, whose cap is now 7000 a day of the 7,500 plan. More rows in `fixture_statistics` and `fixture_lineup_players`.
- Pick results become partly cup-driven. A cup's run of picks over one round is noise; read it as a quality check (issue 07), not a verdict.
