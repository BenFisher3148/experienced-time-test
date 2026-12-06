# Experienced Time Experiment

This browser task pilots a duration-choice prediction. When two intervals have the same clock duration and display, will the interval with six prepared-rule changes be chosen as longer more often than the interval with two? The task is designed for dry runs and feasibility checks.

## Run locally

From the repository root, serve the experiment directory with Python 3.

```sh
python3 -m http.server 8276 --bind 127.0.0.1 --directory duration-task
```

Open [the local task](http://127.0.0.1:8276/) in Chromium or Chrome. Practice both rules, then follow the rule sequence on each preparation screen. Respond to duration choices with **1** or **2** and to probe questions with **F** for yes or **J** for no. The buttons also accept clicks. Download the JSON log from the completion screen. The task has no server-side storage, external assets or submissions.

Add `?seed=112` to the local URL to repeat that trial order. A browser run gets a new session ID even when its seed matches an earlier run. Keep the window visible and its size fixed during each timed interval. The readiness probes time out at 1,500 ms and the duration choices at 6,000 ms. The on-screen practice teaches the two rule definitions. Check rule proficiency and sequence following separately in a participant pilot.

## Protocol

There are 44 trials per session. The seed shuffles them without changing the balance.

| Trial type | Count | Design |
| --- | ---: | --- |
| Primary pair | 12 | Two 14-second intervals use the same six visual cues at 1.5, 3.5, 5.5, 7.5, 9.5 and 11.5 seconds. The alternating and grouped schedules have six and two rule changes. Cross interval order, the mapping of rule A, and all three placements of the three-position grouped run. |
| Unequal-duration control | 4 | A 12.7-second interval and a 14-second interval use the same alternating schedule and cues. Cross the position of the longer interval and the rule mapping. |
| Diagnostic catch | 28 | Interrupt an interval at a sampled checkpoint from 0 to 12 seconds and show a digit that calls for opposite answers under the two rules. Cover each schedule and checkpoint with both rule mappings and both probe positions. Each session tests four grouped switches and eight grouped repeats after onset. Rotating the seed across residues modulo three covers both transition types at every grouped checkpoint. |

The rule-changing schedule is shown before each timed interval. During the interval, the display shows a central fixation point and rings of the same size and duration in both schedules. Each ring lasts 120 ms. The next checkpoint occurs 500 ms after ring onset. There is no task response during a timed interval.

## Session logs

Version 1 JSON contains a session ID, source, seed and ordered trial records. Each record holds the interval order, rule sequence, conditions, and probe details where applicable. Scheduled event times are relative to interval onset. Actual event and response timestamps use the browser's monotonic clock in milliseconds. The app logs the fixation, cue starts and ends, samples, and interval endings at animation-frame callbacks. A probe records its display callback. A timed-out response has no entry timestamp.

Validation reconstructs the full plan from the seed and checks interval completeness, presentation markers, their planned times, visible-window status and recorded display dimensions. It checks actual digital callback timing against a provisional 50 ms threshold. The same frame signatures and stable display dimensions support a check of the matched screen stimulus. Physical presentation times and fixation still need separate measurements. See the [analysis plan](ANALYSIS.md) for timing, readiness, control and interpretation details.

## Check and dry-run

Use Node.js 20 or later. The protocol, analysis and synthetic-data
commands use the standard library. From the repository root:

```sh
node duration-task/protocol.test.mjs
node duration-task/analysis.test.mjs
node duration-task/browser-check/trace.test.mjs
node duration-task/simulate.mjs build/duration-task
node duration-task/analysis.mjs --checks-only build/duration-task/positive/*.json
node duration-task/analysis.mjs build/duration-task/positive/*.json
node duration-task/analysis.mjs build/duration-task/nearChance/*.json
node duration-task/analysis.mjs build/duration-task/reversed/*.json
```

The simulator writes 24 synthetic sessions for each of the three choice profiles with the same schema as the browser. File names are reused on repeat runs under the chosen output directory. Keep different study runs in separate directories.

The dry run recovered these participant-weighted estimates from 288 choices
per profile. Intervals describe the synthetic runs.

| Synthetic profile | Alternating choice | 95% bootstrap interval |
| --- | ---: | ---: |
| Positive | 75% | 70.49–79.51% |
| Near chance | 50% | 45.49–54.51% |
| Reversed | 25% | 20.49–29.51% |

## Browser dry run

From the repository root, install the locked Playwright dependency and
its matching Chromium build. On a fresh Linux host, see the
[Playwright system dependencies](https://playwright.dev/docs/browsers#install-system-dependencies)
if Chromium reports missing libraries. The package is used for browser
verification.

```sh
npm ci --prefix duration-task/browser-check
npm --prefix duration-task/browser-check run install-browser
npm --prefix duration-task/browser-check test
npm --prefix duration-task/browser-check run test:real-clock
```

Both runs launch headless Chromium and start an HTTP server on an unused
loopback port. The accelerated run uses a virtual clock to complete all
44 trials, including both timeout paths, validate the downloaded JSON
and compare the first matched pair's fixation and cue screenshots.

The real-clock run takes about 30 seconds. It presents the first matched
primary pair at normal speed and prints the two elapsed intervals, the
six relative cue onsets per interval and their deviations from plan. It
checks the order and timing of every visible frame transition against
the 50 ms digital tolerance, both against the plan and between the two
intervals. It also compares the paired fixation screenshots and stimulus
styles, geometry and display dimensions.

The console gives the output directory under `build/duration-browser/`.
It contains a result report, screenshots and, for the accelerated run,
the downloaded test-session JSON. Each run gets a new output directory.
The root `.gitignore` excludes `/build/`. If you copy `duration-task/`
into another Git repository, add that rule before running.
The verification package ignores its own `node_modules/`. Keep the
automated test-session JSON out of participant datasets.

The real-clock measurements track browser DOM presentation events on a
monotonic clock. Validate physical screen onset, dropped frames and
input-device latency with external instruments before interpreting
timing in a participant pilot.
