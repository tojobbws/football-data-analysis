# What goes with the misses of คู่น่าจับตา (2026-12-03)

Owner's question: the คู่น่าจับตา list misses a lot and it is not luck. Which numbers or inputs make the analysis wrong?

Script: `scripts/research/featured-miss-drivers.ts` (read-only, $0). Population: 520 settled DAILY Hybrid AI picks, v1.6 to v2.1.1, 24 pick days (474 AH, 46 O/U). Of these, 80 were listed (featured-ai-v4/v5). "vs market" = result minus the no-vig market probability of the pick at publish. 95% CI clustered by pick day. 26 inputs were tested, so one or two false leads are expected by chance. A finding counts only if it has the same sign before and after 23 Nov.

## Headline

| group | W-L | hit | vs market |
|---|---|---|---|
| all picks | 266-228 | 52.7% | +2.2 [-0.7, +5.1] |
| featured | 41-35 | 53.6% | +2.8 [-10.1, +15.7] |
| featured from 23 Nov | 22-22 | 50.6% | -0.2 |

The list has not done worse than the price. It has also not done better: since 23 Nov it is a coin flip, and most of the picks sit on lines priced near 50/50.

## Featured losses (35)

- 20: post-match xG was also against the pick, so the match really went the other way (a misread).
- 8: xG was close.
- 7: xG favoured the pick (bad luck). 4 losses had our own red card by 75′.

## Findings that held in both periods

1. **Backing the team with the better recent results earns nothing over the price.** These were AH tertiles, high against low.
   - Goal difference per game over the last 10, picked team minus opponent: 47.5% against 62.8% (−15.2 pts [−25.2, −5.2]; −16.4 before 23 Nov, −14.4 after).
   - Points per game over the last 5: 48.7% against 62.3% (−13.4 [−22.3, −4.4]; −11.9 / −14.9).
   - Elo expected score: 49.5% against 62.7% (−13.3 [−23.4, −3.2]).
   - The market already prices recent form. The AI's measured edge comes from underdog or level picks where the picked team is NOT ahead on form: 49-29 before 23 Nov (+10.7) and 49-22 after (+16.4). Both are above market.
2. **The list selects exactly the group without an edge.** Featured AH picks are 64% favourites, against 44% of the unlisted picks, and their form gap is larger (0.75 against 0.45 pts/game). Featured favourites went 22-24 (giving 0.25–0.75: 14-20). Featured underdogs or level picks that were not ahead on form went 11-4.
3. **O/U picks are below market:** 15-29, 32.9%, −17.8 [−31.9, −3.7]. Before 23 Nov 11-22, after 4-7. OVER 10-19, UNDER 5-10.

## Did not hold or no signal

Table rank (+22.7 before 23 Nov, +2.7 after), H2H, finishing luck (GD − xGD), the opponent's absences, rest days, market move, number of agreeing answers, bookmaker count, hours to kick-off, and the stated market probability.

## Caveats

- This was found in-sample. H2 (underdog ≥ 5 pts over favourite, at ≥ 100 picks each, from 30 Nov) is already pre-registered; these figures do not replace that test.
- The featured sample is small (80 picks). Featured-only CIs are wide.
- Red cards and late goals are not predictable before the match.

## Sanity check before featured-ai-v7 (owner, same day)

Scripts: `scripts/research/featured-v7-sanity.ts` and `scripts/research/featured-v7-replay.ts`. Both are read-only and cost $0.

**Underdog regime.** These are the underdog or level sides of the AH main line, whoever the AI picked.

| population | before 23 Nov | from 23 Nov |
|---|---|---|
| 474 picked AH fixtures | +4.5 pts [-2.8, +11.9] | +0.3 [-3.8, +4.5] |
| all 845 DAILY decision fixtures | +4.6 [-2.1, +11.3] | +2.2 [-1.4, +5.9] |
| all fixtures, underdog not ahead on form (blind) | +3.8 | +2.7 |
| same, where the AI did not pick the underdog | +0.7 [-3.6, +4.9] over the whole window | |

There was a mild underdog regime of about +2 to +5 pts, with CIs that cross zero. The form condition alone adds nothing over all underdogs (+3.3 against +3.6). The group the AI picked (+10.7 / +16.4) sits roughly 7 to 14 pts above the blind baseline. Underdogs on NO_PICK fixtures also did +5.7.

**CLV (AH picks).**
- Underdog/level and not ahead: +0.76% [-0.23, +1.75] (+1.36% before 23 Nov, +0.16% after).
- Favourite and ahead: +1.28% [-0.36, +2.92].
- Favourite and not ahead: +1.22% [+0.32, +2.12].

The closing line does not back the result gap. The underdog group's lead is in results only, so it may be regime plus variance.

**v7 replay (in-sample, volume only).** Over 24 pick days:
- v6 rules: 100 picks, 52.5%, CLV +1.0%.
- v7 (v6 plus the gate): 65 picks, 72.1%, CLV +0.1%. That is 2.7 picks a day; 6 of 24 days would have no list.
- 72% is not evidence, because the gate was found on these days.
