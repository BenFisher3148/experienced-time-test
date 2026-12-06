import {
  CHOICE_DEADLINE_MS, PROBE_DEADLINE_MS, VERSION, createPlan, intervalEvents, isSeed,
} from './protocol.mjs';

const RULE_LABELS = {
  parity: 'Is the digit even?',
  magnitude: 'Is the digit greater than five?',
};
const PRACTICE = [
  ['parity', 4, 'yes'],
  ['parity', 7, 'no'],
  ['magnitude', 7, 'yes'],
  ['magnitude', 4, 'no'],
];

const element = id => document.getElementById(id);
const workspace = document.querySelector('.workspace');
const stimulus = element('stimulus');
const screens = [...workspace.querySelectorAll('.panel')];
const responseButtons = [element('response-first'), element('response-second')];
const seedParam = new URL(location.href).searchParams.get('seed');
const seed = seedParam === null ? crypto.getRandomValues(new Uint32Array(1))[0] : Number(seedParam);
let session;
let plan;
let record;
let trialIndex = 0;
let intervalIndex = 0;
let practiceIndex = 0;
let presentation = null;
let waiting = null;

function showScreen(id, focus = true) {
  workspace.hidden = false;
  document.body.classList.remove('presenting');
  stimulus.hidden = true;
  for (const screen of screens) screen.hidden = screen.id !== id;
  if (focus) element(id).querySelector('h1').focus({preventScroll: true});
}

function showStimulus(frame) {
  stimulus.dataset.frame = frame;
  stimulus.hidden = false;
  document.body.classList.add('presenting');
  workspace.hidden = true;
}

function showPractice() {
  const [rule, digit] = PRACTICE[practiceIndex];
  element('practice-rule').textContent = RULE_LABELS[rule];
  element('practice-digit').textContent = digit;
  showScreen('practice');
}

function showPreparation() {
  const trial = plan[trialIndex];
  const current = trial.intervals[intervalIndex];
  const a = current.rules[0];
  const b = a === 'parity' ? 'magnitude' : 'parity';
  element('interval-title').textContent = intervalIndex === 0 ? 'Prepare for interval 1' : 'Prepare for interval 2';
  element('progress').textContent = `Trial ${trialIndex + 1} of ${plan.length}`;
  element('rule-a').textContent = RULE_LABELS[a];
  element('rule-b').textContent = RULE_LABELS[b];
  element('sequence').replaceChildren(...current.rules.map(rule => {
    const item = document.createElement('li');
    item.textContent = rule === a ? 'A' : 'B';
    return item;
  }));
  element('start-interval').disabled = false;
  showScreen('prepare');
}

function armResponse(response, timestamp) {
  const isProbe = response === 'probe';
  const deadline = isProbe ? PROBE_DEADLINE_MS : CHOICE_DEADLINE_MS;
  const values = isProbe ? ['yes', 'no'] : ['first', 'second'];
  const labels = isProbe ? ['Yes (F)', 'No (J)'] : ['First (1)', 'Second (2)'];
  const digit = element('probe-digit');
  element('response-title').textContent = isProbe ? 'Answer using your current rule' : 'Which interval seemed longer?';
  digit.hidden = !isProbe;
  digit.textContent = isProbe ? record.plan.catch.digit : '';
  responseButtons.forEach((button, index) => {button.textContent = labels[index];});
  waiting = {
    values, keys: isProbe ? ['f', 'j'] : ['1', '2'], shownMs: timestamp, deadline,
    timer: setTimeout(() => finishResponse('timeout'), Math.max(0, timestamp + deadline - performance.now())),
  };
  showScreen('response');
}

function finishResponse(value) {
  if (!waiting) return;
  const {shownMs, deadline, timer} = waiting;
  const now = performance.now();
  if (now < shownMs || now - shownMs > deadline) value = 'timeout';
  record.response = {value, shownMs, enteredMs: value === 'timeout' ? null : now};
  clearTimeout(timer);
  waiting = null;
  session.trials.push(record);
  intervalIndex = 0;
  trialIndex += 1;
  if (trialIndex < plan.length) {
    record = {plan: plan[trialIndex], intervals: []};
    showPreparation();
  } else {
    element('session-details').textContent = `Session ${session.id} • seed ${session.seed}`;
    showScreen('finished');
  }
}

function startInterval() {
  if (presentation || waiting) return;
  element('start-interval').disabled = true;
  const sequence = intervalEvents(record.plan, intervalIndex);
  const trace = {events: [], display: null, visibilityLost: false, displayChanged: false};
  let start;
  let next = 0;
  presentation = trace;

  function step(timestamp) {
    if (start === undefined) {
      start = timestamp;
      trace.display = {width: innerWidth, height: innerHeight, pixelRatio: devicePixelRatio};
      trace.visibilityLost ||= document.hidden || !document.hasFocus();
    }

    while (next < sequence.length && sequence[next].plannedMs <= timestamp - start) {
      const event = sequence[next++];
      if (event.frame !== 'probe') showStimulus(event.frame);
      trace.events.push({...event, actualMs: timestamp});
    }
    if (next < sequence.length) {
      requestAnimationFrame(step);
      return;
    }

    record.intervals.push(trace);
    presentation = null;
    if (sequence.at(-1).type === 'probe') {
      armResponse('probe', timestamp);
    } else if (intervalIndex + 1 < record.plan.intervals.length) {
      intervalIndex += 1;
      requestAnimationFrame(() => showPreparation());
    } else {
      requestAnimationFrame(time => armResponse('choice', time));
    }
  }

  requestAnimationFrame(step);
}

element('begin').addEventListener('click', () => {
  if (!isSeed(seed) || (seedParam !== null && !/^\d+$/.test(seedParam))) {
    element('setup-error').textContent = 'Use a numeric seed from 0 to 4294967295.';
    element('setup-error').hidden = false;
    return;
  }
  plan = createPlan(seed);
  session = {version: VERSION, id: crypto.randomUUID(), source: 'browser', seed, trials: []};
  record = {plan: plan[0], intervals: []};
  showPractice();
});

for (const button of document.querySelectorAll('[data-practice]')) {
  button.addEventListener('click', () => {
    if (button.dataset.practice !== PRACTICE[practiceIndex][2]) {
      element('practice-feedback').textContent = 'Try this rule again.';
      return;
    }
    element('practice-feedback').textContent = '';
    practiceIndex += 1;
    if (practiceIndex === PRACTICE.length) showPreparation();
    else showPractice();
  });
}

element('start-interval').addEventListener('click', startInterval);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && presentation) presentation.visibilityLost = true;
});
window.addEventListener('blur', () => {
  if (presentation) presentation.visibilityLost = true;
});
window.addEventListener('resize', () => {
  if (presentation) presentation.displayChanged = true;
});
responseButtons.forEach((button, index) => {
  button.addEventListener('click', () => {
    if (waiting) finishResponse(waiting.values[index]);
  });
});
window.addEventListener('keydown', event => {
  if (!waiting || event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
  const index = waiting.keys.indexOf(event.key.toLowerCase());
  if (index < 0) return;
  event.preventDefault();
  finishResponse(waiting.values[index]);
});
element('download').addEventListener('click', () => {
  const file = new Blob([JSON.stringify(session, null, 2)], {type: 'application/json'});
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = `duration-session-${session.id}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
