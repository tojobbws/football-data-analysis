# Featured list v5: domestic cups may be watched matches

Status: accepted by the owner on 2026-12-01, migration 0066. List version `featured-ai-v5`. Supersedes ADR 0018 only on the leagues left out.

## Context

From ai-v1 to ai-v4 the Copa del Rey was left out of the featured list. Six domestic cups now become tracked competitions with picks (ADR 0027), and the owner wants their ties to be eligible for watched matches as well.

## Decision

- **Copa del Rey back in:** `featured-ai-v5` removes it from the leagues left out. Every domestic cup (League Cup, FA Cup, Copa del Rey, Coppa Italia, DFB-Pokal, Coupe de France) is eligible.
- **No data-quality condition.** A cup tie may be listed even when one side lacks xG.
- **Everything else as in v4:**
  - the pool is Hybrid AI picks at MEDIUM or higher
  - 3/3 agreement first, then the ai-v1 order
  - at most 5 per pick day, with no cap per league
  - the list is chosen once after the daily run
- **Switch day:** v5 replaces v4 from the first pick day v4 has not listed. v4 rows stay as they are.
- **Migration:** like 0060, visitors may read v5 rows, and `fp_admin_review()` reports v5 against every Hybrid AI pick of its period outside its left-out leagues.

## Consequences

The featured record splits at the switch day. Comparing v5 with v4 mixes two changes: the cups, and whatever the cup ties do to the day's pool.
