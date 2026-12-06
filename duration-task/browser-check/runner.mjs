import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, mkdir, readFile, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {
  CHOICE_DEADLINE_MS, PROBE_DEADLINE_MS, createPlan, intervalEvents,
} from '../protocol.mjs';
import {validateSession} from '../validation.mjs';
import {checkTrace, matchFrames} from './trace.mjs';

const SEED = 3;
const VIEWPORT = {width: 1280, height: 800};
const RULES = {parity: 'Is the digit even?', magnitude: 'Is the digit greater than five?'};
const PLAN = createPlan(SEED);

async function serveTask() {
  const routes = new Map();
  for (const [route, file, type] of [
    ['/', 'index.html', 'text/html; charset=utf-8'],
    ['/task.css', 'task.css', 'text/css; charset=utf-8'],
    ['/task.mjs', 'task.mjs', 'text/javascript; charset=utf-8'],
    ['/protocol.mjs', 'protocol.mjs', 'text/javascript; charset=utf-8'],
  ]) {
    routes.set(route, {body: await readFile(new URL(`../${file}`, import.meta.url)), type});
  }
  const server = createServer((request, response) => {
    const pathname = request.url.split('?')[0];
    if (pathname === '/favicon.ico') {
      response.writeHead(204).end();
      return;
    }
    const asset = routes.get(pathname);
    if (!asset) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {'Content-Type': asset.type}).end(asset.body);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return server;
}

async function enterTask(page, url, click) {
  const response = await page.goto(url);
  assert.equal(response.status(), 200);
  assert.equal(await page.title(), 'Experienced Time Experiment');
  assert.equal(await page.locator('#setup').isVisible(), true);
  await click(page.locator('#begin'));
  for (const answer of ['yes', 'no', 'yes', 'no']) {
    assert.equal(await page.locator('#practice').isVisible(), true);
    await click(page.locator(`[data-practice="${answer}"]`));
  }
}

async function checkPreparation(page, trial, index) {
  const rules = trial.intervals[index].rules;
  const a = rules[0];
  assert.equal(await page.locator('#prepare').isVisible(), true);
  assert.equal(await page.locator('#progress').textContent(), `Trial ${trial.id} of ${PLAN.length}`);
  assert.equal(await page.locator('#interval-title').textContent(), `Prepare for interval ${index + 1}`);
  assert.equal(await page.locator('#rule-a').textContent(), RULES[a]);
  assert.equal(await page.locator('#rule-b').textContent(), RULES[a === 'parity' ? 'magnitude' : 'parity']);
  assert.deepEqual(await page.locator('#sequence li').allTextContents(), rules.map(rule => rule === a ? 'A' : 'B'));
}

async function captureFrame(page, directory, label, frame) {
  const stimulus = page.locator(`#stimulus[data-frame="${frame}"]`);
  assert.equal(await stimulus.isVisible(), true, `Expected a visible ${frame} frame`);
  const pixels = await page.screenshot({path: join(directory, `${label}-${frame}.png`), timeout: 1200});
  assert.equal(await stimulus.isVisible(), true, `The ${frame} frame changed during capture`);
  return createHash('sha256').update(pixels).digest('hex');
}

async function runAccelerated(page, url, directory) {
  // Playwright's normal click waits for animation frames, which are paused here.
  const click = async locator => {
    assert.equal(await locator.isVisible(), true);
    assert.equal(await locator.isEnabled(), true);
    await locator.evaluate(element => element.click());
  };

  const clockStart = Date.UTC(2026, 11, 4);
  await page.clock.install({time: clockStart});
  await page.clock.pauseAt(clockStart + 1000);
  await enterTask(page, url, click);
  assert.equal(PLAN[0].kind, 'primary');
  const screenshots = [];
  const expectedResponses = [];

  for (const trial of PLAN) {
    for (const [index] of trial.intervals.entries()) {
      await checkPreparation(page, trial, index);
      await click(page.locator('#start-interval'));
      await page.clock.runFor(20);
      const comparePixels = trial.id === 1;
      const capture = {};
      if (comparePixels) capture.fixation = await captureFrame(page, directory, `interval-${index + 1}`, 'fixation');
      let previous = 0;
      for (const event of intervalEvents(trial, index).slice(1)) {
        await page.clock.fastForward(event.plannedMs - previous);
        previous = event.plannedMs;
        if (comparePixels && event.type === 'cue-on' && !capture.cue) {
          capture.cue = await captureFrame(page, directory, `interval-${index + 1}`, 'cue');
        }
      }
      if (comparePixels) screenshots.push(capture);
      await page.clock.runFor(75);
    }

    assert.equal(await page.locator('#response').isVisible(), true);
    if (trial.kind === 'catch') {
      assert.equal(await page.locator('#probe-digit').textContent(), String(trial.catch.digit));
    } else {
      assert.equal(await page.locator('#response-title').textContent(), 'Which interval seemed longer?');
    }

    const expire = (trial.kind === 'catch' && !expectedResponses.some(item => item.kind === 'catch'))
      || trial.id === 1;
    if (expire) {
      await page.clock.fastForward(trial.kind === 'catch' ? PROBE_DEADLINE_MS : CHOICE_DEADLINE_MS);
      expectedResponses.push({kind: trial.kind, value: 'timeout'});
    } else if (trial.kind === 'catch') {
      const value = trial.catch.expected;
      await page.keyboard.press(value === 'yes' ? 'f' : 'j');
      expectedResponses.push({kind: trial.kind, value});
    } else {
      const [first, second] = trial.intervals;
      const selectFirst = trial.kind === 'control' ? first.durationMs > second.durationMs : trial.id % 2 === 0;
      await page.keyboard.press(selectFirst ? '1' : '2');
      expectedResponses.push({kind: trial.kind, value: selectFirst ? 'first' : 'second'});
    }
  }

  assert.equal(await page.locator('#finished').isVisible(), true);
  const downloaded = page.waitForEvent('download');
  await click(page.locator('#download'));
  const download = await downloaded;
  const path = join(directory, 'accelerated-session.json');
  await download.saveAs(path);
  const session = JSON.parse(await readFile(path, 'utf8'));
  assert.deepEqual(validateSession(session), [], 'The downloaded browser log must validate');
  assert.equal(session.seed, SEED);
  assert.equal(session.source, 'browser');
  assert.equal(session.trials.length, 44);
  assert.equal(session.trials.flatMap(trial => trial.intervals).length, 74);
  assert.deepEqual(session.trials.map(trial => ({kind: trial.plan.kind, value: trial.response.value})), expectedResponses);
  const counts = Object.fromEntries(['primary', 'control', 'catch'].map(kind => [
    kind, session.trials.filter(trial => trial.plan.kind === kind).length,
  ]));
  assert.deepEqual(counts, {primary: 12, control: 4, catch: 28});
  const timeouts = session.trials.filter(trial => trial.response.value === 'timeout');
  assert.deepEqual(timeouts.map(trial => trial.plan.kind).sort(), ['catch', 'primary']);
  assert.ok(timeouts.every(trial => trial.response.enteredMs === null));
  assert.equal(screenshots.length, 2);
  assert.notEqual(screenshots[0].fixation, screenshots[0].cue, 'The cue and fixation must be visually distinct');
  assert.deepEqual(screenshots[0], screenshots[1], 'The paired fixation and cue pixels must match');
  return {trials: 44, intervals: 74, counts, timeouts: timeouts.length, matchingFrameSha256: screenshots[0]};
}

async function observeVisibleFrames(page) {
  await page.evaluate(() => {
    const stimulus = document.getElementById('stimulus');
    const mark = stimulus.firstElementChild;
    window.durationCheckFrames = [];
    // Capture the DOM transition clock before reading styles and geometry.
    new MutationObserver(() => {
      if (stimulus.hidden) return;
      const frame = stimulus.dataset.frame;
      if (window.durationCheckFrames.at(-1)?.frame === frame) return;
      const at = performance.now();
      const rect = mark.getBoundingClientRect();
      const shape = getComputedStyle(mark);
      const signature = JSON.stringify([
        innerWidth, innerHeight, devicePixelRatio, rect.x, rect.y, rect.width, rect.height,
        getComputedStyle(stimulus).backgroundColor, shape.color, shape.backgroundColor,
        shape.borderWidth, shape.borderColor, shape.borderRadius,
      ]);
      window.durationCheckFrames.push({frame, at, signature});
    }).observe(stimulus, {attributes: true, attributeFilter: ['hidden', 'data-frame']});
  });
}

async function runRealClock(page, url, directory) {
  await enterTask(page, url, locator => locator.click());
  await observeVisibleFrames(page);
  const trial = PLAN[0];
  assert.equal(trial.kind, 'primary');
  const intervals = [];
  const frames = [];
  const hashes = [];
  for (let index = 0; index < trial.intervals.length; index += 1) {
    await checkPreparation(page, trial, index);
    await page.evaluate(() => { window.durationCheckFrames = []; });
    await page.locator('#start-interval').click();
    await page.locator('#stimulus[data-frame="fixation"]').waitFor({state: 'visible'});
    hashes.push(await captureFrame(page, directory, `interval-${index + 1}`, 'fixation'));
    await page.locator(index === 0 ? '#prepare' : '#response').waitFor({state: 'visible', timeout: 18000});
    const trace = await page.evaluate(() => window.durationCheckFrames);
    frames.push(trace);
    const timing = checkTrace(intervalEvents(trial, index), trace);
    assert.equal(timing.cueOnsetsMs.length, 6);
    intervals.push({schedule: trial.intervals[index].schedule, ...timing});
  }

  await page.keyboard.press('2');
  await checkPreparation(page, PLAN[1], 0);
  const maximumPairedFrameDifferenceMs = matchFrames(frames[0], frames[1]);
  assert.equal(hashes[0], hashes[1], 'The paired real-clock fixation pixels must match');
  return {intervals, maximumPairedFrameDifferenceMs, fixationSha256: hashes[0], matchingFrameSignatures: frames[0].length};
}

async function main() {
  const [mode] = process.argv.slice(2);
  if (!['accelerated', 'real-clock'].includes(mode) || process.argv.length !== 3) {
    throw new Error('Usage: node runner.mjs accelerated|real-clock');
  }

  const artifacts = fileURLToPath(new URL('../../build/duration-browser/', import.meta.url));
  await mkdir(artifacts, {recursive: true});
  const directory = await mkdtemp(join(artifacts, `${mode}-`));
  const server = await serveTask();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const url = `${origin}/?seed=${SEED}`;
  let browser;
  try {
    browser = await chromium.launch();
    const page = await browser.newPage({viewport: VIEWPORT, acceptDownloads: true});
    const errors = [];
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.route('**/*', async route => {
      if (new URL(route.request().url()).origin === origin) await route.continue();
      else {
        errors.push('The task attempted to make a request outside its local server');
        await route.abort();
      }
    });
    const result = mode === 'accelerated'
      ? await runAccelerated(page, url, directory)
      : await runRealClock(page, url, directory);
    assert.deepEqual(errors, [], 'Unexpected browser error or non-local request');
    const report = {mode, browser: browser.version(), seed: SEED, viewport: VIEWPORT, ...result};
    await writeFile(join(directory, 'result.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report, null, 2));
    console.log(`Artifacts: ${directory}`);
  } finally {
    try {
      await browser?.close();
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  }
}

await main();
