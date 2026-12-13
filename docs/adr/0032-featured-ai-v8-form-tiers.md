# Featured list v8: four handicap picks, ordered by form tiers

Status: **draft for the owner's approval**, written 2026-12-04. Nothing is deployed. Migration 0069. List version `featured-ai-v8`, visible to visitors in place of `featured-ai-v6` (ADR 0029) from its first pick day. The name is v8 because `featured-ai-v7` is already the shadow list of ADR 0031, which this ADR does not touch.

Update 2026-12-13 (owner): from pick day 2026-12-13 v8 also leaves out a pick whose price moved 2+ points toward it before the decision (`gate: 'NO_MARKET_MOVE'`, ADR 0034). Read the review below in two parts, before and from that day.

## Context

- **The 3-of-3 order did not hold.** ADR 0018 put picks that all three answers gave ahead of 2-of-3 picks, on the finding that 3/3 picks did better. On v2.1.1 that finding did not repeat:
  - ADR 0029's replay (499 settled three-vote picks, 23 pick days) found no measured value in the stated confidence, and none in the lead given to 3/3. The five-a-day list with the stored level went -0.022 u/pick [-0.215, +0.170] over 92 picks, and with the majority level +0.018 [-0.171, +0.207] over 95.
  - `scripts/research/hybrid-vote-vs-single.ts` (860 finished DAILY decisions, 580 on v2.1.1): the majority hit 53.0%, the three answers pooled 53.3%, and the three single answers ranged from 51.3% to 55.8% on identical input. The spread is noise.
- **The visible list leaned toward favourites that had no edge.** `docs/research/featured-miss-drivers-2026-12-03.md` (520 settled DAILY picks, 24 pick days): backing the side with the better recent form earned nothing over the price (points over the last 5, high tertile 48.7% against low 62.3%), and 64% of listed handicap picks were favourites, against 44% of unlisted ones.
- **That same note weakens the case for any gate.** Every underdog-or-level side in the window beat its price by +2 to +5 pts with intervals that cross zero, and the form condition alone adds nothing. So this is a hypothesis about ordering, not a finding.
- **A bug let moved matches into the list.** On 3 Dec 2026 `featured-ai-v6` listed Al Shabab v Al-Ettifaq and Al-Hilal v Al Diriyah with picks published on 20 Nov, VOID because the matches were rescheduled. `featuredDayMatches` took the newest prediction of a fixture with no status or age filter. The spotlight film fetch was patched on 4 Dec (`832e9fa`); the list itself was not.

## Decision

`FEATURED_AI_V8` is `FEATURED_AI_V6` with these changes:

- **Pool.**
  - DAILY Hybrid AI picks of the pick day (14:00 → 14:00 Thai), market `ASIAN_HANDICAP` only (`allowOverUnder: false`).
  - **Every confidence qualifies**, LOW included (`confidenceFloor: 'ANY'`). Only a rules pick, an Over/Under pick, a NO_PICK and an excluded league are out.
  - Excluded leagues are v6's: 296, 1129, 536, 36, 7.
- **Size.** `maxPerDay: 4`, `maxPerLeague: 4` (no cap per league below the day's 4). Chosen once, after the 14:00 run, as every chosen-once list since ADR 0014. A day with fewer qualifying picks gets a shorter list or none; nothing is relaxed to fill it.
- **Order (`order: 'FORM_TIERS'`, `formTier()` and `compareAi` in `packages/analysis/src/featured.ts`).**
  1. **Tier 1:** the AI picked against the side ahead on recent form: `formGap5 < 0`, where `formGap5` is the picked side's points per game over its last 5 minus the opponent's, `(3W + D) / matches` from the decision input's `last_5`. If either team's `last_5` is missing, the pick is not tier 1.
  2. **Tier 2:** every other pick whose line is **not** in the favourite zone, `-1.0 <= line <= -0.5`. A pick with no line counts as outside the zone.
  3. **Tier 3:** the remaining picks, with the line in the zone. They fill a slot only when tiers 1 and 2 hold fewer than 4 matches.
  4. **Inside a tier:** the big five leagues (39, 140, 78, 135, 61), then fewer data gaps, then earlier kick-off, then fixture id.
  - **Not read:** the agreement of the three answers (3/3 against 2/3) and the AI's confidence, stored or majority. `rankByAgreement` is off.
- **The VOID / stale fix (`Repository.featuredDayMatches`).** The prediction taken for a match must not be VOID, and must have been published for the kick-off the fixture has now: `abs(fixture.kickoff_at - prediction.kickoff_at) <= 12 h`. A prediction stores the kick-off it was published with, so a match moved after the pick shows as a change, and the check does not depend on the clock. A fresher pick of the same match, written for the new kick-off, is found in its place. It applies to every list version that reads this query, including the hourly legacy jobs and the v7 shadow. A match left with no current pick has no candidate and is treated as unpublished, so the day's list waits for it until the run's 16:00 cut-off, as it would for any match the run has not reached.
- **Switch.** `featured-ai-v8` replaces `featured-ai-v6` from the first pick day v6 has not listed (the switch-day rule of ADR 0015: one visible list per pick day, the earlier version wins). The site, the films, the recap fetch, the monitor and the admin review read v8 first.
- **Migration 0069** (rollback `supabase/rollbacks/0069_rollback.sql`):
  - `featured_selections_public_read` lets visitors read v8 rows (and still v1 to v6). v7 stays hidden.
  - `fp_admin_review()` reports `featured-ai-v8` with its own comparison group, with v6's excluded leagues.

## What it would have listed

`scripts/research/featured-v8-tiers.ts`, read-only, 23 pick days from 8 Nov to 3 Dec 2026 (the days with DAILY picks; the prompt version changed over the window). It runs `reserveFeatured(FEATURED_AI_V8)` on every DAILY handicap pick that was not VOID and was not moved.

| | per day |
|---|---|
| eligible picks, tier 1 / 2 / 3 | 4.22 / 8.65 / 4.83 |
| listed | 3.83 (tier 1 / 2 / 3: 2.39 / 1.09 / 0.35) |

- 21 of 23 days had 4 matches, 2 days were short (1 and 3), none was empty.
- Of 88 listed slots, **55 were tier 1, 25 tier 2, 8 tier 3.** On days with many eligible picks the list is all tier 1 (10 days had 4 of 4).
- The listed slots went 48 won (half wins included), 33 lost, 6 pushes, 1 pending. This is **in-sample**: the tiers were read off these same days, so it is volume context and not evidence.

## Pre-registered review

The checkpoint is fixed before the first v8 list. The criteria below are a proposal; the owner confirms or changes them before the switch. `scripts/research/featured-v8-shadow-report.ts` is not written yet; the review would use the method of `featured-v7-shadow-report.ts`.

- **When:** at 100 settled v8 picks, counted from the first v8 pick day, or 8 weeks after it, whichever comes first.
- **Measures**, clustered by pick day, pushes left out, half outcomes as half:
  - (a) v8's hit rate against the market's no-vig probability of the same picks (result against the price);
  - (b) v8's mean CLV;
  - (c) the same two measures for an ai-v6 replay on the same pick days, from the stored decisions.
- **Keep v8 if** (a) is not below 0 and (b) is not below 0 and v8 is not behind the v6 replay on (a) by more than 3 pts. **Otherwise** the owner chooses between v6 and a new version. Nothing switches by itself.
- **Power.** At 100 picks the interval on (a) is about ±10 pts wide, so only a large gap can show. A result inside that interval is not a reason to say the order works or does not.

## Consequences

- **The list changes for visitors.** It is shorter (4, not 5), it holds Over/Under no longer, it can hold LOW (LEAN) picks, and most slots will be picks against the recent form. Nothing in the user-facing copy states the count or the rule, so no page text changes; the match page and the pick itself do not change.
- **/performance** counts v8 days as it counted v6 days. The count of the list restarts with v8 (ADR 0004).
- **ADR 0031's shadow loses its baseline.** v7's review compares it with v6 on the same pick days. v6 stops producing lists at the switch, so for new days v7 would be compared with v8 or with a replay of v6. This ADR does not change v7, which keeps running unchanged; the owner decides whether to re-base, end or keep it. Note that v7's gate and v8's tier 1 overlap on purpose (both read `formGap5`), so the two are not independent tests of the same idea.
- **A limit of tier 1.** It reads a 5-match record, which the miss-drivers note found had no edge over the price in either direction on its own. If the review finds no gain, the 4-a-day cap and the VOID fix still stand.
- **Rollback.** Set the job back to `FEATURED_AI_V6` in `workers/analysis/src/cli.ts` and `featured-once-job.ts` (a revert of the code commit), redeploy the workers and web, then run `supabase/rollbacks/0069_rollback.sql`. v8 rows stay in the table and are hidden from visitors. The VOID / stale filter can stay in a rollback; it only removes picks that were never current.
