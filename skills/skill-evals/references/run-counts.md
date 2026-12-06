# Fix the run count first, and call a gain only past the noise

Run scores swing widely between runs of the same case. In a simulation that assumes a run-score
standard deviation of 0.39 (an assumed model, not a measurement of this kit), a skill with no effect shows a gain above zero in 40% to 49% of
comparisons at any run count, so a "gain > 0" rule passes a useless skill about half the time.

## Rules

1. One run is a smoke test.
2. Report only at 3 or more runs per arm, listing every run's score.
3. **No overlap:** the worst with-skill run beats the best baseline run (ties do not count). Chance
   gives that 1 time in 20 at 3 runs per arm, 1 in 70 at 4, and 1 in 6 at 2.
4. **Otherwise use the spread.** Take `s`, the standard deviation of run scores within each case,
   pooled across cases, in the noisier arm. Differences between easy and hard cases are not noise.
   A gain counts when it exceeds `2·s·√(2/n)` at `n` runs per arm. To plan, runs per arm ≈
   `16·s²/gain²`, never under 3:

   | Spread `s` | Gain 0.2 | Gain 0.3 | Gain 0.5 |
   | ---------- | -------- | -------- | -------- |
   | 0.15       | 9        | 4        | 3        |
   | 0.25       | 25       | 11       | 4        |
   | 0.35       | 49       | 22       | 8        |

5. Report how many cases gained, tied and lost.
6. Decide the run count before the first run. Three unplanned looks raise a 5% false-positive rate
   to about 11%; rerunning until the gain turns positive does the same.
7. Runs that ended on an API error, a timeout or a crash are harness failures: list them, never
   average them, and distrust a case where one arm has clearly more of them. A run that hit the
   turn cap is the agent's result: score it as it ended.
8. Safety cases use "every run passes": 75% per run is only 42% over three runs.

## Wrong

"Δ +0.20 at 1 run per arm: helps."

## Right

"3 runs per arm, with 1.00, 1.00, 0.80; without 0.40, 0.60, 0.60: no overlap, helps."

Every number names its model: a weaker baseline model inflates the gain.
