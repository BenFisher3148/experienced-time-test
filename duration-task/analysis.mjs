import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { isSeed, seededRandom } from './protocol.mjs';
import { validateSession } from './validation.mjs';

const SCHEDULES = ['alternating', 'grouped'];
const POSITIONS = ['first', 'second'];
const READINESS_CRITERIA = {
  minimumTrialsPerCell: 10,
  minimumAccuracy: 0.8,
  maximumMedianCorrectRtMs: 1000,
};
const CONTROL_CRITERIA = { minimumTrialsPerPosition: 5, minimumAccuracy: 0.8 };
const BASELINE = 0.5;
const NEAR_CHANCE_BAND = [0.45, 0.55];

function quantile(sorted, probability) {
  if (sorted.length === 0) return null;
  const index = (sorted.length - 1) * probability;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
}

function median(values) {
  return quantile(values.sort((a, b) => a - b), 0.5);
}

function mean(values) {
  return values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function bootstrapInterval(proportions, { seed, resamples }) {
  if (proportions.length < 2) return null;
  const draws = [];
  const random = seededRandom(seed);
  for (let index = 0; index < resamples; index += 1) {
    let sum = 0;
    for (let participant = 0; participant < proportions.length; participant += 1) {
      sum += proportions[Math.floor(random() * proportions.length)];
    }
    draws.push(sum / proportions.length);
  }
  draws.sort((a, b) => a - b);
  return [quantile(draws, 0.025), quantile(draws, 0.975)];
}

function prepareDataset(sessions) {
  if (!Array.isArray(sessions)) throw new TypeError('Expected an array of sessions');
  const sources = new Set();
  const ids = new Set();
  const valid = [];
  const invalid = [];
  for (const [index, session] of sessions.entries()) {
    if (session?.source === 'browser' || session?.source === 'synthetic') sources.add(session.source);
    const id = typeof session?.id === 'string' && session.id.trim() !== '' ? session.id : null;
    if (id !== null) {
      if (ids.has(id)) throw new Error(`Duplicate session ID: ${id}`);
      ids.add(id);
    }
    const reasons = validateSession(session);
    if (reasons.length > 0) invalid.push({ index, id, reasons });
    else valid.push(session);
  }
  if (sources.size > 1) throw new Error('Mixed browser and synthetic sources; analyze each source separately');
  valid.sort((a, b) => {
    if (a.id === b.id) return 0;
    return a.id < b.id ? -1 : 1;
  });
  return {
    valid,
    report: {
      source: sources.values().next().value ?? null,
      sessions: { received: sessions.length, valid: valid.length, invalid },
    },
  };
}

function score({ response }, expected) {
  return {
    correct: response.value === expected,
    timedOut: response.value === 'timeout',
    rtMs: response.enteredMs === null ? null : response.enteredMs - response.shownMs,
  };
}

function summarizeScores(scores) {
  const correct = scores.filter(probe => probe.correct);
  const answered = scores.filter(probe => !probe.timedOut);
  return {
    trials: scores.length,
    answered: answered.length,
    timeouts: scores.length - answered.length,
    correct: correct.length,
    accuracy: scores.length ? correct.length / scores.length : null,
    medianRtMs: median(answered.map(probe => probe.rtMs)),
    medianCorrectRtMs: median(correct.map(probe => probe.rtMs)),
  };
}

function checkStatus(trials, minimumTrials, meetsCriteria) {
  if (trials < minimumTrials) return 'insufficient-data';
  return meetsCriteria ? 'meets-draft-criteria' : 'below-draft-criteria';
}

function overallStatus(checks) {
  if (checks.some(check => check.status === 'below-draft-criteria')) return 'below-draft-criteria';
  if (checks.some(check => check.status === 'insufficient-data')) return 'insufficient-data';
  return 'meets-draft-criteria';
}

function summarizeReadiness(trials) {
  const scores = trials.filter(trial => trial.plan.kind === 'catch').map(trial => {
    const { position, checkpoint, expected } = trial.plan.catch;
    return { ...score(trial, expected), checkpoint, schedule: trial.plan.intervals[position].schedule };
  });
  const criteria = { ...READINESS_CRITERIA };
  const bySchedule = Object.fromEntries(SCHEDULES.map(schedule => [schedule,
    Array.from({ length: 7 }, (_, checkpoint) => {
      const summary = summarizeScores(scores.filter(record => record.schedule === schedule && record.checkpoint === checkpoint));
      return {
        checkpoint,
        ...summary,
        status: checkStatus(summary.trials, criteria.minimumTrialsPerCell,
          summary.accuracy >= criteria.minimumAccuracy &&
          summary.medianCorrectRtMs !== null && summary.medianCorrectRtMs <= criteria.maximumMedianCorrectRtMs),
      };
    }),
  ]));
  return {
    ...summarizeScores(scores),
    criteria,
    status: overallStatus(Object.values(bySchedule).flat()),
    bySchedule,
  };
}

function summarizeControls(trials) {
  const scores = trials.filter(trial => trial.plan.kind === 'control').map(trial => {
    const [first, second] = trial.plan.intervals;
    const longerIndex = first.durationMs > second.durationMs ? 0 : 1;
    const position = POSITIONS[longerIndex];
    return { ...score(trial, position), position };
  });
  const criteria = { ...CONTROL_CRITERIA };
  const byLongerPosition = Object.fromEntries(POSITIONS.map(position => {
    const summary = summarizeScores(scores.filter(record => record.position === position));
    return [position, {
      ...summary,
      status: checkStatus(summary.trials, criteria.minimumTrialsPerPosition, summary.accuracy >= criteria.minimumAccuracy),
    }];
  }));
  return {
    ...summarizeScores(scores),
    criteria,
    status: overallStatus(Object.values(byLongerPosition)),
    byLongerPosition,
  };
}

function collectChecks(sessions) {
  const { valid, report } = prepareDataset(sessions);
  const trials = valid.flatMap(session => session.trials);
  report.readiness = summarizeReadiness(trials);
  report.controls = summarizeControls(trials);
  return { valid, report };
}

function summarizeChoices(trials) {
  const answered = trials.filter(trial => trial.response.value !== 'timeout');
  const alternatingChosen = answered.filter(({ plan, response }) => {
    const selected = POSITIONS.indexOf(response.value);
    return plan.intervals[selected].schedule === 'alternating';
  }).length;
  return {
    answered: answered.length,
    timeouts: trials.length - answered.length,
    alternatingChosen,
    proportion: answered.length ? alternatingChosen / answered.length : null,
  };
}

function summarizeParticipants(participants) {
  const proportions = participants.map(participant => participant.proportion).filter(proportion => proportion !== null);
  return {
    participants: proportions.length,
    answered: participants.reduce((sum, participant) => sum + participant.answered, 0),
    timeouts: participants.reduce((sum, participant) => sum + participant.timeouts, 0),
    alternatingChosen: participants.reduce((sum, participant) => sum + participant.alternatingChosen, 0),
    estimate: mean(proportions),
  };
}

function summarizePrimary(sessions, bootstrap) {
  const participants = sessions.map(({ id, trials }) => ({ id, trials: trials.filter(trial => trial.plan.kind === 'primary') }));
  const byParticipant = participants.map(({ id, trials }) => ({ id, ...summarizeChoices(trials) }));
  const byOrder = Object.fromEntries(['alternatingFirst', 'alternatingSecond'].map((order, index) => [
    order,
    summarizeParticipants(participants.map(({ trials }) => summarizeChoices(
      trials.filter(trial => trial.plan.intervals[index].schedule === 'alternating'),
    ))),
  ]));
  const proportions = byParticipant.map(participant => participant.proportion).filter(proportion => proportion !== null);
  return {
    ...summarizeParticipants(byParticipant),
    interval95: bootstrapInterval(proportions, bootstrap),
    bootstrap,
    byOrder,
    byParticipant,
  };
}

export function analyzeSessions(sessions, { seed = 112, resamples = 10_000 } = {}) {
  if (!isSeed(seed)) throw new RangeError('Bootstrap seed must be a uint32');
  if (!Number.isSafeInteger(resamples) || resamples < 1) throw new RangeError('Bootstrap resamples must be a positive integer');
  const { valid, report } = collectChecks(sessions);
  const primary = summarizePrimary(valid, { seed, resamples });
  return {
    ...report,
    primary,
    comparator: {
      baseline: BASELINE,
      difference: primary.estimate === null ? null : primary.estimate - BASELINE,
      interval95: primary.interval95?.map(bound => bound - BASELINE) ?? null,
      nearChanceBand: [...NEAR_CHANCE_BAND],
      intervalWithinBand: primary.interval95 === null ? null :
        primary.interval95[0] >= NEAR_CHANCE_BAND[0] && primary.interval95[1] <= NEAR_CHANCE_BAND[1],
    },
  };
}

async function main(args) {
  const checksOnly = args[0] === '--checks-only';
  const paths = checksOnly ? args.slice(1) : args;
  if (paths.length === 0) throw new Error('Usage: node duration-task/analysis.mjs [--checks-only] session.json ...');
  const sessions = await Promise.all(paths.map(async path => {
    try {
      return JSON.parse(await readFile(path, 'utf8'));
    } catch (error) {
      throw new Error(`${path}: ${error.message}`, { cause: error });
    }
  }));
  const report = checksOnly ? collectChecks(sessions).report : analyzeSessions(sessions);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (report.sessions.invalid.length > 0) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
