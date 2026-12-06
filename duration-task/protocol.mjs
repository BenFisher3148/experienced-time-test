export const VERSION = 1;
export const STEP_MS = 2000;
export const PAIR_DURATION_MS = 14000;
export const PROBE_DEADLINE_MS = 1500;
export const CHOICE_DEADLINE_MS = 6000;

const SHORT_CONTROL_MS = 12700;
const CUE_LEAD_MS = 500;
const CUE_LENGTH_MS = 120;
const SAMPLE_POSITIONS = 7;

export function isSeed(seed) {
  return Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff;
}

export function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

export function shuffled(values, random) {
  const order = [...values];
  for (let index = order.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [order[index], order[other]] = [order[other], order[index]];
  }
  return order;
}

function interval(schedule, a, runStart, durationMs = PAIR_DURATION_MS) {
  const b = a === 'parity' ? 'magnitude' : 'parity';
  const rules = Array.from({length: SAMPLE_POSITIONS}, (_, index) => {
    const useB = schedule === 'alternating' ? index % 2 === 1 : index >= runStart && index < runStart + 3;
    return useB ? b : a;
  });
  return {schedule, rules, durationMs};
}

export function createPlan(seed) {
  if (!isSeed(seed)) throw new RangeError('Use a seed from 0 to 4294967295.');

  const trials = [];
  const schedules = ['alternating', 'grouped'];
  const random = seededRandom(seed);
  for (const a of ['parity', 'magnitude']) {
    for (const position of [0, 1]) {
      for (const runStart of [1, 2, 3]) {
        const pair = schedules.map(schedule => interval(schedule, a, runStart));
        trials.push({kind: 'primary', intervals: position === 0 ? pair : pair.reverse()});
      }
      const pair = [SHORT_CONTROL_MS, PAIR_DURATION_MS].map(ms => interval('alternating', a, 2, ms));
      trials.push({kind: 'control', intervals: position === 0 ? pair : pair.reverse()});
    }
  }

  for (let checkpoint = 0; checkpoint < SAMPLE_POSITIONS; checkpoint += 1) {
    for (const [scheduleIndex, schedule] of schedules.entries()) {
      for (const mirror of [0, 1]) {
        const position = (checkpoint + scheduleIndex + mirror) % 2;
        // Keep the grouped sequence the same across the two mappings at this checkpoint.
        const runStart = 1 + (2 * checkpoint + seed % 3) % 3;
        const a = mirror === 0 ? 'parity' : 'magnitude';
        const digit = (checkpoint + scheduleIndex) % 2 === 0 ? 4 : 7;
        const target = interval(schedule, a, runStart);
        const rule = target.rules[checkpoint];
        const expected = (rule === 'parity' ? digit % 2 === 0 : digit > 5) ? 'yes' : 'no';
        const intervals = position === 0 ? [target] : [interval(schedules[1 - scheduleIndex], a, runStart), target];
        trials.push({kind: 'catch', intervals, catch: {position, checkpoint, digit, expected}});
      }
    }
  }
  return shuffled(trials, random).map((trial, index) => ({id: index + 1, ...trial}));
}

export function intervalEvents(trial, intervalIndex) {
  const probe = trial.catch?.position === intervalIndex;
  const plannedEnd = probe ? trial.catch.checkpoint * STEP_MS : trial.intervals[intervalIndex].durationMs;
  const events = [];
  if (plannedEnd > 0) events.push({type: 'onset', plannedMs: 0, frame: 'fixation'});
  for (let index = 1; index < SAMPLE_POSITIONS; index += 1) {
    const sample = index * STEP_MS;
    if (sample > plannedEnd) break;
    const cue = sample - CUE_LEAD_MS;
    events.push({type: 'cue-on', plannedMs: cue, frame: 'cue'});
    events.push({type: 'cue-off', plannedMs: cue + CUE_LENGTH_MS, frame: 'fixation'});
    if (sample < plannedEnd) events.push({type: 'sample', plannedMs: sample, frame: 'fixation'});
  }
  events.push(probe
    ? {type: 'probe', plannedMs: plannedEnd, frame: 'probe'}
    : {type: 'offset', plannedMs: plannedEnd, frame: 'blank'});
  return events;
}
