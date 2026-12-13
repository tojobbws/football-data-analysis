# Featured list v9 as a shadow: the side that looks weaker on paper, no traps

Status: accepted by the owner on 2026-12-13 as a **shadow only** (options 1 and 2 of the 13 Dec criteria review). List version `featured-ai-v9`. Visitors keep seeing `featured-ai-v8` (ADR 0032). No migration: visitors' read policy stops at the versions it names, so v9 rows stay admin only, like v7's.

## Context

After a 1-of-4 night (pick day 12 Dec 2026), the owner asked which criteria should choose the daily คู่น่าจับตา, using all the data the pipeline holds.

**The sweep.** `scripts/research/featured-criteria-sweep.ts` (read-only). Raw output: `docs/research/featured-criteria-sweep-2026-12-13.out.md`.
- Pool: 692 settled DAILY Hybrid AI handicap picks over 34 pick days, every prompt version, not VOID, written for the current kick-off.
- Each fact known at 14:00 was bucketed and measured in two eras: A, decided before the 30 Nov 2026 run (443 picks), and B, from it (249).
- Measures: hit rate, hit against the no-vig price, flat units, and CLV.
- A fact counts as a lead only when both eras agree in sign on price and on units, with n ≥ 25 in each.

**What held in both eras.**

| | hit | vs price | units/pick |
|---|---|---|---|
| picked side 5+ places **lower** in the table | 63% | +12.2 | +0.16 |
| opponent better on xG (for − against, last 10) by 0.3+ | 61% | +10.8 | +0.12 |
| last-5 form level or slightly ahead (0 to 0.6) | 61% | +10.9 | +0.13 |
| fav −0.75 or deeper with 3 of 3 answers | 40% | −11.0 | −0.24 |
| price moved toward the pick before 14:00 (same line) | 44% | −7.8 | −0.18 |
| picked side 5+ places higher | 44% | −6.0 | −0.15 |
| form lead > 0.6 / xG better / Elo ≥ 0.60 | 47–48% | −1.9 to −3.5 | −0.08 to −0.11 |

**Every fact that makes the picked side look stronger on paper went below the price, and the same facts read the other way went above it.** One reading: the price already carries what the table, the form and the ratings say, and a little more.

**Why v8's tier 1 has lagged.** v8's tier 1 is "form behind" (formGap5 < 0). It was good in era A (61%) and bad in era B (43%, −0.18 u). The group that held in both eras is "form level or slightly ahead", which tier 1 does not cover.

**Backtest.** `scripts/research/featured-criteria-backtest.ts` builds lists of 4 a day over the same 34 days, with the production `reserveFeatured`. Raw output: `docs/research/featured-criteria-backtest-2026-12-13.out.md`.

| | era A | era B | all |
|---|---|---|---|
| v8 (form tiers) | 65%, +0.18 u | 47%, −0.11 u | 57%, +0.07 u [−0.07, +0.21] |
| v9 rule below | 67%, +0.23 u | 53%, −0.00 u | 61%, +0.13 u [+0.01, +0.26] |
| big five first only | 63%, +0.16 u | 38%, −0.23 u | 53%, +0.00 u |

**Limits.**
- The v9 rule was written after reading these same days, so era B is not a clean out-of-sample test.
- The intervals of v8 and v9 overlap.
- CLV does not back the gap. In era A the v9 lists averaged +0.5% CLV against v8's +0.8%. Only in era B was it higher, +1.9% against +1.2%. Part of the gain may be a period in which underdogs did well everywhere.
- In the backtest, 6 of 34 days held fewer than 4 picks.

**Option 2 is mostly in place already.** ADR 0033 keeps DAILY −0.75 / −1 picks that all three answers gave as shadow from 12 Dec 2026, so they are not published and cannot be listed. Of the deeper favourite picks with 3 of 3, the −1.25 and beyond group went 19-14.5 at +0.07 u (35 picks). It does not lose, so the visible list does not get a new gate. v9 keeps the full trap as tested.

## Decision

`FEATURED_AI_V9` is `FEATURED_AI_V8` with two changes, plus `shadow: true`. It keeps v8's pool and size: handicap only, any confidence, 4 a day, chosen once, the same excluded leagues.

1. **Gate `NO_TRAPS`** (`isTrap`). A pick is out when either holds:
   - the line is −0.75 or deeper (giving 0.75 goals or more) and all three answers gave the pick;
   - the picked side's no-vig handicap probability moved toward it by 2 points or more between the opening and the decision, on an unchanged line (`market.movement` of the decision input).
2. **Order `PAPER_UNDERDOG`.** Candidates are sorted by `paperStrength`, ascending: the number of these 4 flags that make the picked side look stronger.
   1. Its points per game over the last 5 lead by more than 0.6.
   2. Its xG for minus xG against over the last 10 is better by 0.3 or more (`comparison.last_10`).
   3. It stands 5 or more places higher in the table (`comparison.league_table.rank`).
   4. Its Elo expected score is 0.60 or more.

   An unknown figure raises no flag. Ties are broken as in v8: big five leagues, fewer data gaps, earlier kick-off, fixture id.

The thresholds sit in `PAPER_FLAGS` and are frozen; any change is a new version. The featured job runs v8, then v7, then v9 in the same run. A shadow list blocks only itself.

`featuredDayMatches` now also returns `comparison.last_10`, the table ranks, the Elo expected score and the market movement from the decision input. `paperInputs` turns these into the picked side's figures.

## Update 2026-12-13: the market-move gate on the visible list

The owner asked for the market-move half of the trap on the visible list at once, in time for the 13 Dec pick run. From pick day 2026-12-13, `FEATURED_AI_V8` carries `gate: 'NO_MARKET_MOVE'`. A pick is left out when `marketMovedToPick` holds: its no-vig handicap price moved 2 points or more toward the picked side between the opening and the decision, on an unchanged line. Everything else in v8 is unchanged.

**Why in place.** A new visible version would need a migration for visitors' read policy and a web deploy, and could not be ready that day. v8's lists before 13 Dec stay as they were.

**What this does to ADR 0032's review.** That review now covers v8 with this gate from 13 Dec. It should be read in two parts, before and from that day.

**Evidence.** In the sweep, the move went 44% (−0.18 u, 70 picks), below the price in both eras. A dry run of 10–12 Dec showed what the gate would have changed:
- 10 Dec: Mjallby v Pafos (LOSS) is replaced by Marseille v Celta Vigo (HALF_LOSS);
- 11 Dec: Udinese v Frosinone (WIN) is replaced by Adelaide v Macarthur (WIN);
- 12 Dec: no change.

v9 keeps the whole trap (`NO_TRAPS`), so the two lists still differ only in the deep 3/3 favourites and in the order.

## Pre-registered review

Fixed before the first v9 list. Run `scripts/research/featured-v9-shadow-report.ts`.

- **When:** at 60 settled v9 picks, or 28 days after its first list, whichever comes first.
- **Same pick days as v8.** CONFIRMED rows only; intervals are clustered by pick day.
- **Propose v9 for visitors only if all three hold:**
  - (a) v9's units per pick are above v8's;
  - (b) v9's mean CLV is at least v8's;
  - (c) v9's hit is not below the price (vs market ≥ 0).
- **Otherwise** v9 stays shadow or is dropped. Nothing switches by itself; a switch is a new owner decision.
- **Power.** At 60 picks the 95% interval on units per pick is about ±0.25 wide, so only a large gap can show.

## Consequences

- Nothing changes for visitors, films or /performance.
- The admin can read the v9 rows in `featured_selections` from the first pick day after the workers are deployed.
- `scripts/research/featured-v9-dry-check.ts` prints the v9 list the code would choose for past days next to v8's stored list. It reads production and writes nothing.
- **Rollback:** remove the v9 line from `workers/analysis/src/cli.ts` and redeploy the workers. Rows written so far stay in the table, hidden from visitors.
