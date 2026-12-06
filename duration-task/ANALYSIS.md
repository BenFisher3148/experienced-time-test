# Draft analysis of duration choices

This analysis implements the exploratory report-level prediction for the [duration task](README.md). When schedules differ in prepared rule changes and share clock duration and visual input, participants are predicted to choose the alternating, six-change interval as longer more often than the grouped, two-change interval.

## Run the analysis

Use Node.js 20 or later. Supply one version 1 session JSON file per participant and analyze browser and synthetic datasets separately. Record the set of session files and review the outcomes of the independent checks before opening the duration-choice results.

```sh
node duration-task/analysis.mjs --checks-only session-a.json session-b.json
node duration-task/analysis.mjs session-a.json session-b.json
```

The CLI prints JSON to standard output. A rejected session is listed with its ID when available, zero-based index in the supplied file list, and validation reasons. The CLI exits with status 1 when any session is invalid, while still reporting results for valid sessions. A duplicate session ID, mixed sources, or an unreadable or malformed JSON file stops the run with an error. Use a separate participant roster or pseudonym system to verify that each person contributes one session. Unique session IDs alone cannot establish this.

## Primary estimate

Only equal-duration primary trials contribute choices. For each answered trial, decode the selected interval from the recorded first or second response and identify its schedule. For each participant, divide their alternating choices by their answered primary trials, then average those participant proportions with equal weight. An estimate of 0.60 means 60% alternating choices on average within participant. A timeout contributes to the timeout count. A valid session with zero answered primary trials appears in `byParticipant` with a null proportion and contributes no value to the estimate.

`primary.interval95` is an exploratory percentile interval for the group mean. Draw the contributing participants with replacement, preserving their original count and each selected participant's entire proportion. Compute the mean on each draw and take linearly interpolated empirical 2.5th and 97.5th percentiles. Sort participants by session ID before resampling for reproducible results across input file orders. The CLI uses 10,000 resamples and seed 112 with the protocol's linear congruential generator. The programmatic `analyzeSessions(sessions, { seed, resamples })` API accepts an unsigned 32-bit seed and a positive integer draw count. An interval requires at least two contributing participants. A small sample, especially one with similar proportions, can give deceptively narrow intervals. Compare `byOrder.alternatingFirst` with `byOrder.alternatingSecond` to inspect order sensitivity and check answer and timeout counts for response imbalance.

## Independent readiness and control checks

These are draft pilot thresholds to review for feasibility and fix before a confirmatory study. The checks aggregate valid trials across participants. Report the denominators, timeout counts, accuracy and reaction times, with results by schedule and zero-based checkpoint for catches and by position of the longer interval for controls. The control intervals use the same alternating schedule. For both checks, a timeout counts as an incorrect attempt. Compute response latency as `enteredMs - shownMs`, and report median latency for all answered trials and separately for correct answers.

| Check | Proposed pilot criteria |
| --- | --- |
| Rule readiness on speeded, rule-discriminating catch probes | Each of the 14 schedule × checkpoint cells must have at least 10 attempts, at least 80% correct, and a median correct response time at or below 1,000 ms. Checkpoint 0 represents the onset rule. Checkpoints 1–6 represent the sample after each cue. A catch is assigned to the schedule of the probed interval. |
| Physical-duration discrimination | Both positions of the physically longer interval must have at least 5 unequal-duration control trials and at least 80% correct. Score the physically longer interval from planned durations following session timing validation. |

When assigning seeds for a participant pilot, distribute their remainders
modulo three across the sample. Each session checks four grouped
post-onset switches and eight grouped repeats. Across all three seed groups,
both transition types are checked at each grouped post-onset checkpoint.
Inspect those strata before using the combined readiness summaries.

A check meets its criteria when every required cell meets them. A cell with fewer than the required attempts is marked `insufficient-data`. A cell with enough attempts that misses either relevant threshold is marked `below-draft-criteria`. If any cell falls below the draft criteria, the overall check reports that status, even if other cells have insufficient data. These checks help interpret the primary estimate. Each valid session with primary answers contributes regardless of readiness or control result. Inspect the number and reasons for any validation exclusions alongside the subject-level choice counts. Conditioning the primary result on a readiness, accuracy or latency cutoff would change the population being estimated.

## Fixed full-frame comparator

The `comparator` takes 0.50 as the conditional prediction of the fixed full-frame model described by [Roseboom and colleagues](https://doi.org/10.1038/s41467-018-08194-7). It assumes identical timed frames and the same initial state, fixed shared attention and readout settings, exchangeable threshold noise, a common comparison rule with neutral ties, and balanced presentation order. Exclude instructions and probes from the model inputs. Under these assumptions both intervals have exchangeable outputs. The analysis uses that analytic baseline and reports the estimate and its interval after subtracting 0.50. It performs no model fitting or video inference.

The output also compares the entire primary interval to an illustrative near-chance band of 0.45–0.55. This is a proposed five-percentage-point tolerance in either direction to fix in advance for a future held-out comparison. An interval crossing 0.50 can still be compatible with a substantial effect. Even an interval inside the band is solely a descriptive result in this pilot. A positive or reversed synthetic preference exercises the endpoints and direction of the analysis, and a near-chance synthetic preference exercises the baseline comparison. Synthetic data contribute no evidence about participants or the model's empirical predictions.

## Limits of the pilot

The validator checks the recorded digital timing and frame signatures. Independent verification with a photodiode and external clock is still needed to establish physical presentation and timing, including cue lead times, dropped or repeated frames, and response-device latency. Check fixation and record gaze in a human study, since changes in gaze can alter retinal input even for matched screen frames. A separately calibrated gaze-driven comparator needs held-out gaze measurements. A BOLD comparator requires calibrated visual-cortex measurements and independent held-out trials. For either measured model, compare calibrated probabilities with observed choices and account for uncertainty in both.

Probe performance indexes readiness at sampled checkpoints. Preparation demand, schedule predictability and run length, attention to time, fixation, lapse rates and response strategy can all affect a prospective duration report. The gap between the first offset and the second onset is self-paced and measurable from the log. Assess whether it varies with procedure or choice. Compare by-order response counts because timeouts can disturb the balanced order among answered trials. After adequate readiness, timing and physical-duration checks, a reliably reversed preference would challenge the specified directional report prediction. An inference about felt duration needs an additional measurement model linking post-interval choices to experience during the interval.
