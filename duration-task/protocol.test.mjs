import assert from 'node:assert/strict';
import {test} from 'node:test';

import {createPlan, intervalEvents} from './protocol.mjs';
import {simulateSession} from './simulate.mjs';
import {validateSession} from './validation.mjs';

function countChanges(rules) {
  return rules.slice(1).filter((rule, index) => rule !== rules[index]).length;
}

test('the 12 primary pairs cross all positions, rule mappings and grouped run placements', () => {
  const plan = createPlan(17);
  const primary = plan.filter(trial => trial.kind === 'primary');
  assert.equal(primary.length, 12);
  assert.deepEqual(createPlan(17), plan);
  assert.notDeepEqual(createPlan(18), plan);
  const factors = new Set();
  for (const trial of primary) {
    const alternatingPosition = trial.intervals.findIndex(interval => interval.schedule === 'alternating');
    const alternating = trial.intervals[alternatingPosition];
    const grouped = trial.intervals[1 - alternatingPosition];
    assert.equal(countChanges(alternating.rules), 6);
    assert.equal(countChanges(grouped.rules), 2);
    assert.equal(grouped.rules[0], alternating.rules[0]);
    assert.equal(grouped.rules.at(-1), alternating.rules.at(-1));
    assert.deepEqual([...grouped.rules].sort(), [...alternating.rules].sort());
    const groupedStart = grouped.rules.findIndex(rule => rule !== grouped.rules[0]);
    factors.add([alternatingPosition, alternating.rules[0], groupedStart].join(':'));
    const first = intervalEvents(trial, 0);
    assert.deepEqual(first, intervalEvents(trial, 1));
    assert.equal(first.filter(event => event.type === 'cue-on').length, 6);
    assert.equal(first.filter(event => event.type === 'sample' || event.type === 'onset').length, 7);
    assert.equal(first.at(-1).plannedMs, 14000);
  }
  assert.equal(factors.size, 12);
});

test('diagnostic catches cover both schedules, both positions and both rules at every checkpoint', () => {
  const catches = createPlan(29).filter(trial => trial.kind === 'catch');
  assert.equal(catches.length, 28);
  const cells = new Set();
  for (const trial of catches) {
    const {position, checkpoint, digit, expected} = trial.catch;
    const target = trial.intervals[position];
    const parity = digit % 2 === 0;
    const magnitude = digit > 5;
    assert.notEqual(parity, magnitude);
    assert.equal(expected, (target.rules[checkpoint] === 'parity' ? parity : magnitude) ? 'yes' : 'no');
    assert.equal(trial.intervals.length, position + 1);
    const ending = intervalEvents(trial, position).at(-1);
    assert.deepEqual(ending, {type: 'probe', plannedMs: checkpoint * 2000, frame: 'probe'});
    assert.equal(intervalEvents(trial, 0).at(-1).type, position === 0 ? 'probe' : 'offset');
    cells.add([target.schedule, checkpoint, position, target.rules[checkpoint]].join(':'));
  }
  assert.equal(cells.size, 28);
  for (const checkpoint of Array.from({length: 7}, (_, index) => index)) {
    for (const schedule of ['alternating', 'grouped']) {
      const cell = catches.filter(trial =>
        trial.catch.checkpoint === checkpoint && trial.intervals[trial.catch.position].schedule === schedule
      );
      assert.deepEqual(cell.map(trial => trial.catch.position).sort(), [0, 1]);
      assert.equal(new Set(cell.map(trial => trial.catch.expected)).size, 2);
    }
  }
});

test('grouped catch probes include switches in every session and rotate coverage across seeds', () => {
  const acrossSeeds = Array.from({length: 6}, () => new Set());
  for (const seed of [0, 1, 2]) {
    const grouped = createPlan(seed).filter(trial => trial.kind === 'catch'
      && trial.catch.checkpoint > 0 && trial.intervals[trial.catch.position].schedule === 'grouped');
    let switched = 0;
    for (const trial of grouped) {
      const {checkpoint, position} = trial.catch;
      const rules = trial.intervals[position].rules;
      const changed = rules[checkpoint] !== rules[checkpoint - 1];
      if (changed) switched += 1;
      acrossSeeds[checkpoint - 1].add(changed);
    }
    assert.equal(switched, 4);
    assert.equal(grouped.length - switched, 8);
  }
  for (const coverage of acrossSeeds) assert.deepEqual(coverage, new Set([true, false]));
});

test('four unequal-duration controls match the rule schedule and balance the longer position', () => {
  const controls = createPlan(29).filter(trial => trial.kind === 'control');
  assert.equal(controls.length, 4);
  assert.equal(controls.filter(trial => trial.intervals[0].durationMs > trial.intervals[1].durationMs).length, 2);
  for (const {intervals: [first, second]} of controls) {
    assert.deepEqual(first.rules, second.rules);
    assert.deepEqual([first.durationMs, second.durationMs].sort((a, b) => a - b), [12700, 14000]);
  }
});

test('an entire synthetic run round trips with complete records under the browser schema', () => {
  const session = simulateSession(321, 8);
  assert.equal(session.source, 'synthetic');
  assert.equal(session.trials.length, 44);
  assert.deepEqual(validateSession(JSON.parse(JSON.stringify(session))), []);
});

test('validation rejects missing traces, mistimed cues, presentation changes and invalid responses', () => {
  const copy = () => simulateSession(321, 8);
  for (const [change, expected] of [
    [session => session.trials.pop(), /trial count/i],
    [session => session.trials[0].intervals[0].events.splice(1, 1), /event count/i],
    [session => {
      const interval = session.trials.find(record => record.plan.kind === 'primary').intervals[0];
      const cue = interval.events.find(event => event.type === 'cue-on');
      cue.actualMs += 80;
    }, /timing/i],
    [session => {session.trials[0].intervals[0].events[0].frame = 'cue';}, /frame/i],
    [session => {session.trials[0].intervals[0].visibilityLost = true;}, /visibility/i],
    [session => {session.trials[0].plan.intervals[0].rules[0] = 'wrong';}, /plan/i],
    [session => {
      const record = session.trials.find(entry => entry.plan.kind === 'primary');
      record.intervals[1].display.width += 1;
    }, /display/i],
    [session => {
      const record = session.trials.find(entry => entry.plan.kind === 'catch');
      record.response.shownMs += 60;
      record.response.enteredMs += 60;
    }, /probe/i],
    [session => {session.trials[0].response.value = 'maybe';}, /response/i],
  ]) {
    const session = copy();
    change(session);
    assert.match(validateSession(session).join('\n'), expected);
  }
  assert.notEqual(validateSession(null).length, 0);
});
