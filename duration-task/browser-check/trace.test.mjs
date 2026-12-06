import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createPlan, intervalEvents} from '../protocol.mjs';
import {checkTrace, matchFrames} from './trace.mjs';

const primary = createPlan(3)[0];
const timeline = intervalEvents(primary, 0);

function observed(start = 1000, drift = 16) {
  return timeline.filter(event => event.type !== 'sample').map((event, index) => ({
    at: start + event.plannedMs + (index ? drift : 0),
    frame: event.frame,
    signature: event.frame,
  }));
}

test('reports six cue onsets and duration from a trace with a stable relative clock', () => {
  const result = checkTrace(timeline, observed());
  assert.equal(result.intervalMs, 14016);
  assert.equal(result.intervalDeviationMs, 16);
  assert.deepEqual(result.cueOnsetsMs, [1516, 3516, 5516, 7516, 9516, 11516]);
  assert.deepEqual(result.cueDeviationsMs, [16, 16, 16, 16, 16, 16]);
  assert.equal(result.maximumCueDeviationMs, 16);
});

test('rejects missing, misplaced, duplicated or late frames rather than accepting the same cue total', () => {
  const missing = observed().filter((_, index) => index !== 2);
  assert.throws(() => checkTrace(timeline, missing), /frame count/);
  const wrong = observed();
  wrong[2].frame = 'cue';
  assert.throws(() => checkTrace(timeline, wrong), /expected fixation/);
  const late = observed();
  late[1].at += 65;
  assert.throws(() => checkTrace(timeline, late), /timing tolerance/);
  const duplicatedTime = observed();
  duplicatedTime[2].at = duplicatedTime[1].at;
  assert.throws(() => checkTrace(timeline, duplicatedTime), /monotonic/);
});

test('compares paired signatures and relative frame times', () => {
  const first = observed();
  const second = observed(3000, 8);
  assert.equal(matchFrames(first, second), 8);
  second[1].signature = 'different cue';
  assert.throws(() => matchFrames(first, second), /stimulus frames differ/);
});

test('rejects a paired timing mismatch even when both traces are within the planned tolerance', () => {
  const first = observed(1000, -49);
  const second = observed(3000, 49);
  checkTrace(timeline, first);
  checkTrace(timeline, second);
  assert.throws(() => matchFrames(first, second), /paired timing tolerance/);
});
