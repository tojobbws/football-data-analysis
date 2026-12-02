# Featured list v6: the confidence most answers stated

Status: accepted by the owner on 2026-12-02, migration 0068. List version `featured-ai-v6`. Supersedes ADR 0028 only on which confidence the list reads.

## Context

On 2 Dec 2026 Liverpool vs Sunderland was left out of คู่น่าจับตา. All three answers picked Liverpool. The first answer said LOW and the other two said MEDIUM. Since ADR 0013 the confidence stored on a pick is the first answer on the majority side, so the pick was stored LEAN and failed the MEDIUM floor. Which answer comes first is chance, so the floor depended on chance.

The replay `scripts/research/featured-confidence-rule.ts` covered 499 settled three-vote picks over 23 pick days (6 Nov to 1 Dec). Clustered 95% intervals, by pick day:

- **Stated confidence does not track results.**
  - On v2.1.1 club picks, LEAN hit 59.1% (n=74) and MEDIUM 51.9% (n=267).
  - Picks where all three answers said MEDIUM were the weakest group: 47.6%, n=161.
  - The market averages about 50.5% in every group.
- **ADR 0018's lead did not repeat.** On v2.1.1, MEDIUM picks at 3 of 3 hit 49.5% and those at 2 of 3 hit 57.3%. ADR 0018 had found the opposite.
- **Replaying the five-a-day list with the v5 rule on every day:**

  | Rule | Picks | Units/pick | 95% interval |
  |---|---|---|---|
  | Stored confidence | 92 | −0.022 | −0.215 to +0.170 |
  | Majority confidence | 95 | +0.018 | −0.171 to +0.207 |

  The difference is 12 picks in and 9 out. It is noise.
- **Short days:** the stored floor left 6 of 23 days with fewer than five matches.

## Decision

- **Majority confidence:** `featured-ai-v6` reads `majorityConfidence` for the MEDIUM-or-higher floor and for the HIGH-before-MEDIUM step of the order:
  - HIGH when at least two answers on the pick's side said HIGH;
  - MEDIUM when at least two said MEDIUM or HIGH;
  - LOW otherwise.

  Only answers that gave the pick's side count.
- **Fallback:** a pick without votes (prompt before v1.6) uses the stored confidence.
- **Everything else as in v5:**
  - leagues left out
  - 3/3 agreement first, then the ai-v1 order
  - at most 5 per pick day, with no cap per league
  - the list is chosen once after the daily run
- **No change to the picks:** the confidence stored on a pick stays as it is (ADR 0013), and so does the match page.
- **Switch day:** v6 replaces v5 from the first pick day v5 has not listed. v5 rows stay as they are.
- **Migration 0068:** visitors may read v6 rows, and `fp_admin_review()` reports v6 against every Hybrid AI pick of its period outside v5's left-out leagues.

## Consequences

- **A consistency fix, not an accuracy claim.** The rule now follows what most answers said rather than which answer came first. No claim that the list picks better is made next to it.
- **On 2 Dec 2026 the rule would have:**
  - listed Liverpool;
  - dropped Hearts vs Aberdeen;
  - still left out Newcastle vs Man Utd (two of three answers said LOW).
- **The record splits at the switch day.**
- **The confidence floor is still unproven.** The replay found no measured value in the AI's stated confidence. Whether to keep any floor at all is left for a later review.
