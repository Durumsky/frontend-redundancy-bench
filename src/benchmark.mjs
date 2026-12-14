import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { candidatesFor, without } from './candidates.mjs';
import { makeRenderer } from './render.mjs';
import { states } from './task.mjs';

const sumBytes = (units) => units.reduce((sum, unit) => sum + unit.bytes, 0);
const percent = (part, total) => total ? (100 * part / total) : null;

async function saveScreenshot(folder, name, data) {
  await writeFile(join(folder, `${name}.png`), Buffer.from(data, 'base64'));
}

export async function benchmark(browser, compare, html, entry, folder, progress) {
  const start = performance.now();
  const renderer = await makeRenderer(browser, html, entry.mode);
  try {
    const baselines = new Map();
    const checks = { ...renderer.checks };
    for (const state of states) {
      const screenshot = await renderer.capture(state);
      if (!screenshot) throw new Error(`The ${state.id} screen exceeds 2500×5000 pixels.`);
      baselines.set(state.id, screenshot);
      await saveScreenshot(folder, `before-${state.id}`, screenshot);
    }

    const equal = (state, screenshot) => compare(baselines.get(state.id), screenshot, `${entry.id}/${state.id}`);
    const configs = new Map(states.map((state) => [state.id, state]));
    for (const id of ['hover', 'focus']) {
      checks[id] = !(await equal(configs.get('desktop'), baselines.get(id)));
    }

    for (const state of states) {
      if (!(await equal(state, await renderer.capture(state)))) {
        throw new Error(`Unstable baseline in ${state.id}. Run with stable HTML, CSS and assets.`);
      }
    }
    const units = candidatesFor(renderer.sources);
    if (!units.length) return { status: 'unscored', checks, error: 'No measurable units in this mode.' };
    const accepted = renderer.sources.map(() => []);
    let remaining = units;
    let attempts = 0;
    let passes = 0;
    while (remaining.length) {
      const rejected = [];
      passes++;
      for (const unit of remaining) {
        const { source } = unit;
        const original = renderer.sources[source].text;
        const removed = accepted[source];
        await renderer.replace(source, without(original, [...removed, unit]));
        attempts++;
        let unchanged = true;
        for (const state of states) {
          if (!(await equal(state, await renderer.capture(state)))) {
            unchanged = false;
            break;
          }
        }
        if (unchanged) removed.push(unit);
        else {
          await renderer.replace(source, without(original, removed));
          rejected.push(unit);
        }
        if (attempts % 20 === 0) progress(`pass ${passes}, ${attempts} deletion attempts`);
      }
      if (rejected.length === remaining.length) break;
      remaining = rejected;
    }

    const optimized = await renderer.serialize();
    const verify = await makeRenderer(browser, optimized, entry.mode);
    try {
      for (const state of states) {
        const screenshot = await verify.capture(state);
        if (!(await equal(state, screenshot))) throw new Error(`Exported HTML changed the ${state.id} screenshot.`);
        await saveScreenshot(folder, `after-${state.id}`, screenshot);
      }
      if (Object.entries(renderer.checks).some(([key, ok]) => ok && !verify.checks[key])) {
        throw new Error('Exported HTML lost a task check.');
      }
    } finally {
      await verify.close();
    }
    await writeFile(join(folder, 'trimmed.html'), optimized);
    const removed = accepted.flat();
    return {
      status: Object.values(checks).every(Boolean) ? 'scored' : 'incomplete',
      checks, attempts, passes,
      seconds: (performance.now() - start) / 1000,
      total: units.length, removed: removed.length, percent: percent(removed.length, units.length),
      measuredBytes: sumBytes(units), removedBytes: sumBytes(removed),
      bytePercent: percent(sumBytes(removed), sumBytes(units)),
      deletions: removed.map(({ source, kind, label, value, bytes }) => ({ source: source + 1, kind, label, value, bytes })),
    };
  } finally {
    await renderer.close();
  }
}
