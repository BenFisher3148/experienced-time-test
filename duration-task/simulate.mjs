import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {VERSION, createPlan, intervalEvents, seededRandom, shuffled} from './protocol.mjs';

const SIMULATED_DISPLAY = {width: 1280, height: 800, pixelRatio: 1};
const FRAME_MS = 1000 / 60;

export function simulateSession(seed, nAlternatingChosen) {
  const plan = createPlan(seed);
  const random = seededRandom(seed ^ 0x96d37a11);
  const primaryIds = plan.filter(trial => trial.kind === 'primary').map(trial => trial.id);
  if (!Number.isInteger(nAlternatingChosen) || nAlternatingChosen < 0 || nAlternatingChosen > primaryIds.length) {
    throw new RangeError(`Choose the alternating interval on 0 to ${primaryIds.length} trials.`);
  }
  const chooseAlternating = new Set(shuffled(primaryIds, random).slice(0, nAlternatingChosen));
  let now = 1000;
  const trials = plan.map(trial => {
    const intervals = trial.intervals.map((_, index) => {
      const start = now;
      const events = intervalEvents(trial, index).map(event => ({
        ...event, actualMs: start + Math.ceil(event.plannedMs / FRAME_MS) * FRAME_MS,
      }));
      now = events.at(-1).actualMs + 1000;
      return {events, display: {...SIMULATED_DISPLAY}, visibilityLost: false};
    });
    const ending = intervals.at(-1).events.at(-1).actualMs;
    const shownMs = trial.kind === 'catch' ? ending : ending + FRAME_MS;
    const enteredMs = shownMs + 350 + Math.round(random() * 240);

    let value;
    if (trial.kind === 'catch') {
      value = trial.catch.expected;
    } else if (trial.kind === 'control') {
      value = trial.intervals[0].durationMs > trial.intervals[1].durationMs ? 'first' : 'second';
    } else {
      const pickedFirst = (trial.intervals[0].schedule === 'alternating') === chooseAlternating.has(trial.id);
      value = pickedFirst ? 'first' : 'second';
    }
    now = enteredMs + 1000;
    return {plan: trial, intervals, response: {value, shownMs, enteredMs}};
  });
  return {version: VERSION, source: 'synthetic', id: `synthetic-${seed}`, seed, trials};
}

async function main() {
  const [directory] = process.argv.slice(2);
  if (!directory || process.argv.length !== 3) {
    throw new Error('Usage: node duration-task/simulate.mjs OUTPUT_DIRECTORY');
  }
  for (const [scenario, choices] of Object.entries({
    positive: [7, 8, 9, 10, 11, 9],
    nearChance: [4, 5, 6, 7, 8, 6],
    reversed: [1, 2, 3, 4, 5, 3],
  })) {
    const target = join(directory, scenario);
    await mkdir(target, {recursive: true});
    for (let index = 0; index < 24; index += 1) {
      const session = simulateSession(1900 + index, choices[index % choices.length]);
      await writeFile(join(target, `${session.id}.json`), JSON.stringify(session));
    }
    console.log(`${scenario}: 24 synthetic sessions in ${target}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
