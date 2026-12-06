import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeSessions } from './analysis.mjs';
import { CHOICE_DEADLINE_MS } from './protocol.mjs';
import { simulateSession } from './simulate.mjs';

const bootstrap = { seed: 217, resamples: 1000 };

function allowTimeouts(session) {
  // Reserve the full response window before each subsequent trial.
  for (const [index, { intervals, response }] of session.trials.entries()) {
    const delay = index * CHOICE_DEADLINE_MS;
    for (const { events } of intervals) {
      for (const event of events) event.actualMs += delay;
    }
    response.shownMs += delay;
    response.enteredMs += delay;
  }
  return session;
}

test('primary preference weights participants equally and decodes both orders', () => {
  const mostlyTimedOut = allowTimeouts(simulateSession(12, 12));
  const primary = mostlyTimedOut.trials.filter(trial => trial.plan.kind === 'primary');
  for (const trial of primary.slice(1)) {
    trial.response.value = 'timeout';
    trial.response.enteredMs = null;
  }

  const result = analyzeSessions([mostlyTimedOut, simulateSession(21, 0)], bootstrap);
  assert.equal(result.sessions.valid, 2);
  assert.equal(result.primary.participants, 2);
  assert.equal(result.primary.answered, 13);
  assert.equal(result.primary.timeouts, 11);
  assert.equal(result.primary.alternatingChosen, 1);
  assert.equal(result.primary.estimate, 0.5);
  assert.deepEqual(result.primary.interval95, [0, 1]);
  const retainedOrder = primary[0].plan.intervals[0].schedule === 'alternating' ? 'alternatingFirst' : 'alternatingSecond';
  const otherOrder = retainedOrder === 'alternatingFirst' ? 'alternatingSecond' : 'alternatingFirst';
  assert.deepEqual(result.primary.byOrder[retainedOrder], {
    participants: 2, answered: 7, timeouts: 5, alternatingChosen: 1, estimate: 0.5,
  });
  assert.deepEqual(result.primary.byOrder[otherOrder], {
    participants: 1, answered: 6, timeouts: 6, alternatingChosen: 0, estimate: 0,
  });
});

test('bootstrap estimates and fixed baseline differences use interpretable units', () => {
  const sessions = [31, 32, 33, 34].map(seed => simulateSession(seed, 9));
  const result = analyzeSessions(sessions, bootstrap);
  assert.equal(result.primary.estimate, 0.75);
  assert.deepEqual(result.primary.interval95, [0.75, 0.75]);
  assert.deepEqual(result.primary.bootstrap, bootstrap);
  assert.deepEqual(result.primary, analyzeSessions(sessions.toReversed(), bootstrap).primary);
  assert.equal(result.comparator.baseline, 0.5);
  assert.equal(result.comparator.difference, 0.25);
  assert.deepEqual(result.comparator.interval95, [0.25, 0.25]);
  assert.equal(result.comparator.intervalWithinBand, false);
});

test('a near-chance estimate with uncertain preferences can extend beyond the chance band', () => {
  const sessions = [simulateSession(50, 0), simulateSession(51, 12)];
  const { primary, comparator } = analyzeSessions(sessions, bootstrap);
  assert.equal(primary.estimate, 0.5);
  assert.equal(comparator.intervalWithinBand, false);
  assert.deepEqual(comparator.interval95, [-0.5, 0.5]);
  assert.deepEqual(analyzeSessions(sessions.toReversed(), bootstrap).primary, primary);
});

test('an all-timeout participant is reported and contributes no preference estimate', () => {
  const session = allowTimeouts(simulateSession(42, 6));
  for (const trial of session.trials.filter(trial => trial.plan.kind === 'primary')) {
    trial.response.value = 'timeout';
    trial.response.enteredMs = null;
  }

  const result = analyzeSessions([session], bootstrap);
  assert.equal(result.sessions.valid, 1);
  assert.equal(result.primary.participants, 0);
  assert.equal(result.primary.timeouts, 12);
  assert.equal(result.primary.byParticipant[0].proportion, null);
  assert.equal(result.primary.estimate, null);
  assert.equal(result.primary.interval95, null);
  assert.equal(result.comparator.intervalWithinBand, null);
});

test('rule-readiness groups probes by the interrupted interval and sampled position', () => {
  const sessions = Array.from({ length: 12 }, (_, index) => allowTimeouts(simulateSession(100 + index, 9)));
  for (const { trials } of sessions) {
    for (const { plan, response } of trials.filter(trial => trial.plan.kind === 'catch')) {
      const { checkpoint, expected, position } = plan.catch;
      const alternating = plan.intervals[position].schedule === 'alternating';
      if (alternating && checkpoint === 0) {
        response.value = 'timeout';
        response.enteredMs = null;
        continue;
      }
      let latency = alternating ? 300 : 500;
      if (!alternating && checkpoint === 1) latency = 1200;
      response.value = expected;
      response.enteredMs = response.shownMs + latency;
    }
  }

  const result = analyzeSessions(sessions, bootstrap);
  const alternatingOnset = result.readiness.bySchedule.alternating[0];
  const groupedOnset = result.readiness.bySchedule.grouped[0];
  assert.equal(alternatingOnset.checkpoint, 0);
  assert.equal(alternatingOnset.timeouts, alternatingOnset.trials);
  assert.equal(alternatingOnset.accuracy, 0);
  assert.equal(alternatingOnset.medianCorrectRtMs, null);
  assert.equal(groupedOnset.accuracy, 1);
  assert.equal(groupedOnset.medianCorrectRtMs, 500);
  assert.equal(groupedOnset.status, 'meets-draft-criteria');
  const groupedSecondSample = result.readiness.bySchedule.grouped[1];
  assert.equal(groupedSecondSample.accuracy, 1);
  assert.equal(groupedSecondSample.medianCorrectRtMs, 1200);
  assert.equal(groupedSecondSample.status, 'below-draft-criteria');
  assert.equal(result.readiness.bySchedule.alternating[6].medianCorrectRtMs, 300);
  assert.equal(result.readiness.status, 'below-draft-criteria');
  assert.equal(result.primary.estimate, 0.75);
});

test('controls score the physically longer interval for either presentation order', () => {
  const sessions = Array.from({ length: 6 }, (_, index) => simulateSession(200 + index, 0));
  for (const { trials } of sessions) {
    for (const { plan, response } of trials.filter(trial => trial.plan.kind === 'control')) {
      const firstLonger = plan.intervals[0].durationMs > plan.intervals[1].durationMs;
      response.value = firstLonger ? 'first' : 'second';
      response.enteredMs = response.shownMs + 400;
    }
  }

  const { controls, primary } = analyzeSessions(sessions, bootstrap);
  assert.equal(controls.accuracy, 1);
  assert.equal(controls.byLongerPosition.first.accuracy, 1);
  assert.equal(controls.byLongerPosition.second.accuracy, 1);
  assert.equal(controls.status, 'meets-draft-criteria');
  assert.equal(primary.estimate, 0);
});

test('invalid session reasons are visible and no singleton interval is computed', () => {
  const invalid = simulateSession(310, 6);
  invalid.trials.pop();
  const result = analyzeSessions([simulateSession(309, 6), invalid, null], bootstrap);
  assert.equal(result.sessions.received, 3);
  assert.equal(result.sessions.valid, 1);
  assert.deepEqual(result.sessions.invalid.map(({ index, id }) => [index, id]), [[1, invalid.id], [2, null]]);
  assert.ok(result.sessions.invalid.every(({ reasons }) => reasons.length > 0));
  assert.equal(result.primary.estimate, 0.5);
  assert.equal(result.primary.interval95, null);
});

test('a dataset rejects duplicate IDs and mixed sources', () => {
  const session = simulateSession(51, 6);
  const browser = { ...simulateSession(52, 6), source: 'browser' };
  assert.throws(() => analyzeSessions([session, structuredClone(session)]), /duplicate/i);
  assert.throws(() => analyzeSessions([session, browser]), /mixed/i);
});
