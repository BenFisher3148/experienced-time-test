import assert from 'node:assert/strict';
import {MAX_EDGE_DELAY_MS} from '../validation.mjs';

export function checkTrace(timeline, observed) {
  const planned = timeline.filter(event => event.type !== 'sample');
  assert.equal(observed.length, planned.length, 'Visible frame count differs from the plan');
  const start = observed[0].at;
  assert.ok(Number.isFinite(start), 'Missing real-clock onset');
  let previous = -Infinity;
  const cueOnsetsMs = [];
  const cueDeviationsMs = [];
  let maximumCueDeviationMs = 0;
  let maximumFrameDeviationMs = 0;

  for (const [index, event] of planned.entries()) {
    const frame = observed[index];
    assert.equal(frame.frame, event.frame, `Frame ${index + 1}: expected ${event.frame}`);
    assert.ok(Number.isFinite(frame.at) && frame.at > previous, 'Frame times must be monotonic');
    previous = frame.at;

    const observedMs = frame.at - start;
    const deviation = Math.abs(observedMs - event.plannedMs);
    assert.ok(deviation <= MAX_EDGE_DELAY_MS,
      `${event.type} at ${observedMs.toFixed(2)} ms exceeds the ${MAX_EDGE_DELAY_MS} ms timing tolerance from ${event.plannedMs} ms`);
    maximumFrameDeviationMs = Math.max(maximumFrameDeviationMs, deviation);
    if (event.type === 'cue-on') {
      cueOnsetsMs.push(observedMs);
      cueDeviationsMs.push(observedMs - event.plannedMs);
      maximumCueDeviationMs = Math.max(maximumCueDeviationMs, deviation);
    }
  }

  const intervalMs = observed.at(-1).at - start;
  return {
    intervalMs,
    intervalDeviationMs: intervalMs - planned.at(-1).plannedMs,
    cueOnsetsMs,
    cueDeviationsMs,
    maximumCueDeviationMs,
    maximumFrameDeviationMs,
  };
}

export function matchFrames(first, second) {
  const signatures = trace => trace.map(({frame, signature}) => [frame, signature]);
  assert.deepEqual(signatures(first), signatures(second), 'The paired stimulus frames differ');
  let maximumDifferenceMs = 0;
  for (const [index, frame] of first.entries()) {
    const firstMs = frame.at - first[0].at;
    const secondMs = second[index].at - second[0].at;
    const differenceMs = Math.abs(firstMs - secondMs);
    assert.ok(differenceMs <= MAX_EDGE_DELAY_MS,
      `Frame ${index + 1} differs by ${differenceMs.toFixed(2)} ms, beyond the ${MAX_EDGE_DELAY_MS} ms paired timing tolerance`);
    maximumDifferenceMs = Math.max(maximumDifferenceMs, differenceMs);
  }
  return maximumDifferenceMs;
}
