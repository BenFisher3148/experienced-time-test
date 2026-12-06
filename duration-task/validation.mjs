import {isDeepStrictEqual} from 'node:util';
import {CHOICE_DEADLINE_MS, PROBE_DEADLINE_MS, VERSION, createPlan, intervalEvents, isSeed} from './protocol.mjs';

export const MAX_EDGE_DELAY_MS = 50;
const CLOCK_ROUNDING_MS = 0.01;

const nonnegative = value => Number.isFinite(value) && value >= 0;

function validDisplay(display) {
  return display && Number.isInteger(display.width) && display.width > 0
    && Number.isInteger(display.height) && display.height > 0
    && Number.isFinite(display.pixelRatio) && display.pixelRatio > 0;
}

function checkInterval(interval, expected, label, errors) {
  const events = interval?.events;
  if (!Array.isArray(events) || events.length !== expected.length) {
    errors.push(`${label} event count differs from the plan`);
    return null;
  }
  if (interval.visibilityLost !== false) errors.push(`${label} visibility or window focus changed`);
  if (!validDisplay(interval.display)) errors.push(`${label} has an invalid display record`);
  if (interval.displayChanged) errors.push(`${label} display dimensions changed during presentation`);
  const start = events[0]?.actualMs;
  let previous = -Infinity;
  for (const [index, planned] of expected.entries()) {
    const actual = events[index];
    if (actual?.type !== planned.type || actual.plannedMs !== planned.plannedMs) {
      errors.push(`${label} event ${index + 1} differs from the timing plan`);
      continue;
    }
    if (actual.frame !== planned.frame) errors.push(`${label} event ${index + 1} rendered a different frame`);
    const delay = actual.actualMs - start - planned.plannedMs;
    if (!nonnegative(actual.actualMs) || actual.actualMs <= previous
        || !Number.isFinite(delay) || delay < -CLOCK_ROUNDING_MS || delay > MAX_EDGE_DELAY_MS) {
      errors.push(`${label} event ${index + 1} failed the timing tolerance`);
    }
    previous = actual.actualMs;
  }
  return {start, end: events.at(-1)?.actualMs};
}

function checkResponse(response, plan, end, label, errors) {
  const isProbe = plan.kind === 'catch';
  const choices = isProbe ? ['yes', 'no', 'timeout'] : ['first', 'second', 'timeout'];
  const deadline = isProbe ? PROBE_DEADLINE_MS : CHOICE_DEADLINE_MS;
  if (!choices.includes(response?.value) || !nonnegative(response.shownMs)) {
    errors.push(`${label} has an invalid response`);
    return end;
  }
  const gap = response.shownMs - end;
  if (isProbe ? gap !== 0 : !(gap >= 0 && gap <= MAX_EDGE_DELAY_MS)) {
    errors.push(`${label} ${isProbe ? 'probe' : 'choice'} presentation timing differs from the interval ending`);
  }
  if (response.value === 'timeout') {
    if (response.enteredMs !== null) errors.push(`${label} timeout has a response timestamp`);
    return response.shownMs + deadline;
  }
  const latency = response.enteredMs - response.shownMs;
  if (!nonnegative(response.enteredMs) || latency < 0 || latency > deadline) {
    errors.push(`${label} response timing is outside its response window`);
  }
  return response.enteredMs;
}

export function validateSession(session) {
  if (session?.version !== VERSION || !['browser', 'synthetic'].includes(session.source)
      || typeof session.id !== 'string' || !session.id.trim() || !isSeed(session.seed)) {
    return ['Session metadata is invalid'];
  }
  const expected = createPlan(session.seed);
  if (!Array.isArray(session.trials) || session.trials.length !== expected.length) {
    return [`Session trial count differs from ${expected.length} planned trials`];
  }

  const errors = [];
  let previousEnd = -Infinity;
  for (const [index, plan] of expected.entries()) {
    const trial = session.trials[index];
    const label = `Trial ${plan.id}`;
    if (!isDeepStrictEqual(trial?.plan, plan)) {
      errors.push(`${label} rule schedule or order differs from the seeded plan`);
      continue;
    }
    if (!Array.isArray(trial.intervals) || trial.intervals.length !== plan.intervals.length) {
      errors.push(`${label} interval count differs from the plan`);
      continue;
    }

    let end = previousEnd;
    for (const [position, record] of trial.intervals.entries()) {
      const clocks = checkInterval(record, intervalEvents(plan, position), `${label} interval ${position + 1}`, errors);
      if (!clocks) continue;
      if (!(clocks.start > end)) errors.push(`${label} interval timestamps are out of order`);
      end = clocks.end;
    }
    if (plan.kind === 'primary' && !isDeepStrictEqual(trial.intervals[0]?.display, trial.intervals[1]?.display)) {
      errors.push(`${label} display dimensions differ between primary intervals`);
    }
    previousEnd = checkResponse(trial.response, plan, end, label, errors);
  }
  return errors;
}
