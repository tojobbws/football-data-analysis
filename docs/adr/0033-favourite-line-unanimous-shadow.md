# Unanimous favourite picks on -0.75 / -1 are shadow

Status: accepted by the owner on 2026-12-12 (option A). Uses the shadow machinery of ADR 0019 and ADR 0030. The prompt does not change, and the featured list (featured-ai-v8, ADR 0032) does not change.

## Context

The owner asked why คู่น่าจับตา keeps missing. Two read-only studies answered.

1. **Every version.** `docs/research/pick-miss-study-2026-12-12.md` (`scripts/research/pick-miss-study.ts`) covered 1,044 settled handicap picks, from rules-v0.2 to Hybrid AI v2.1.1.
   - Favourites giving 0.75 or 1 goal lost the most: 145 picks, −9.8 pts against the market price, −0.205 units a pick.
   - The loss is negative in every era with at least 20 picks.
   - The picked favourites won only 49% of their games (28% drawn, 23% lost). The price expected about two in three.
2. **The boundary.** `scripts/research/fav-line-gate-check.ts` (`docs/research/fav-line-gate-check-2026-12-12.out.md`) covered settled DAILY Hybrid AI picks. Fair hit is half results at half weight, pushes left out. Intervals are clustered by pick day.

| Picked side's line | Votes | Picks | Fair hit | Market | Units a pick [95% CI] |
|---|---|---|---|---|---|
| −0.75 / −1 | 3 of 3 | 80 | 31.9% | 50.9% | −0.367 [−0.482, −0.252] |
| −0.75 / −1 | 2 of 3 | 29 | 76.2% | 50.9% | +0.301 [−0.015, +0.617] |
| −0.5 | 3 of 3 | 57 | 56.1% | 50.1% | +0.071 |
| −1.25 or more | 3 of 3 | 36 | 55.1% | 50.2% | +0.039 |

The 3-of-3 group on −0.75 / −1 was below the price in both halves of v2.1.1:
- 17–29 Nov: 43 picks, −16.2 pts.
- From 30 Nov: 21 picks, −24.5 pts.

Its CLV is about zero (−0.02%). The closing price did not move away from these picks; the results did.

The neighbouring lines (−0.5, −1.25) are not consistently negative. The 2-of-3 group on the same lines did well, but on few picks.

The reading: when all three answers agree that a side is clearly better, the market already says so. The line asks for a two-goal margin, and the AI argues who is better, not by how much.

## Decision

- `hybridShadowReason(market, { round, line, agree })` returns `'FAV_LINE_UNANIMOUS'` when all of these hold:
  - the round is DAILY;
  - the market is ASIAN_HANDICAP;
  - the picked side's own line is −0.75 or −1 (`FAV_LINE_SHADOW_LINES`);
  - all three answers gave the decision's side (`voteAgreement(votes, side) === 3`).
- Such a decision stays in `hybrid_decisions`.
  - Its round publishes a no-pick row (`NO_CLEAR_SIGNAL`) carrying `FAV_LINE_SHADOW_SUMMARY_TH`: "คู่นี้ระบบเลือกฝั่งต่อในเส้นราวหนึ่งลูก ซึ่งอยู่ระหว่างการวัดผล จึงยังไม่เผยแพร่ตัวเลือก".
  - The AI's own text is left out, the same way as the Over/Under shadow (ADR 0030).
  - Fog stays off the fan pages.
- The following are published as before:
  - 2 of 3 on the same lines;
  - decisions without votes;
  - every other line;
  - every other round.
- `Repository.latestHybridDecision` now also returns `votes`. There is no schema change and no migration.
- Picks already published stay as they are and settle as usual.
- A shadowed match has no SIGNAL pick, so it cannot enter คู่น่าจับตา, previews, pick notes or films. featured-ai-v8 itself is unchanged.

## Review (pre-registered 2026-12-12)

- **What is counted.** `scripts/hybrid-shadow-report.ts` counts the group "AH fav -0.75/-1 3/3 shadow (ADR 0033)". These are decisions whose DAILY round published a no-pick, that is from the first run with this gate. The decision is settled on the 90-minute score.
- **When.** At 60 settled shadow decisions:
  - **Keep the gate** if the group's fair hit is at least 5 pts below its mean market probability.
  - **Remove the gate** otherwise, by a new decision; nothing switches by itself.
- **Widening.** Widening the gate to 2 of 3 (option B) needs its own evidence counted from the deploy day.

## Consequences

- **Fewer published picks.** In the window measured, 11.5% of settled DAILY Hybrid picks fall in this group (80 of 697; 64 of 555 under v2.1.1).
- **In-sample effect.** On the same picks, the published fair hit moves from +1.6 to +4.3 pts against the price (v2.1.1: +2.2 → +4.9), and units from −0.020 to +0.025 a pick. This is the in-sample estimate, not a forecast.
- **Deploy.** Workers only (`workers/analysis`, `packages/database`): no migration, no web change.
