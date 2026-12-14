import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { launchChrome } from './src/chrome.mjs';
import { makePixelComparator } from './src/render.mjs';
import { benchmark } from './src/benchmark.mjs';
import { getEntries } from './src/entries.mjs';
import { generate } from './src/providers.mjs';
import { writeReport } from './src/report.mjs';
import { prompt, states, task } from './src/task.mjs';

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      config: { type: 'string' }, out: { type: 'string' }, classes: { type: 'boolean' },
      demo: { type: 'boolean' }, prompt: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(`Usage:
  node bench.mjs --demo
  node bench.mjs --prompt
  node bench.mjs [--classes] model-a.html model-b.html
  node bench.mjs --config bench.local.json

Options:
  --out DIRECTORY   Parent directory for results (default: results)
  --classes         Test class tokens instead of declarations for input files
  --help            Show this help
`);
    return;
  }
  if (values.prompt) { process.stdout.write(prompt); return; }
  if ([values.demo, !!values.config, !!positionals.length].filter(Boolean).length > 1) {
    throw new Error('Choose one of --demo, --config or HTML files.');
  }
  const entries = await getEntries(values, positionals);
  const out = resolve(values.out ?? 'results');
  await mkdir(out, { recursive: true });
  const directory = await mkdtemp(join(out, `${new Date().toISOString().replaceAll(/[:.]/g, '-')}-`));
  await writeFile(join(directory, 'prompt.txt'), prompt);
  const environment = { browser: null, platform: `${process.platform} ${process.arch}`, node: process.version };
  const runs = [];
  let browser, compare;
  const inputs = entries.map(async (entry) => {
    try {
      if (entry.provider !== 'file') console.log(`[${entry.label}] Generating HTML…`);
      return { html: await generate(entry) };
    } catch (error) {
      return { error: error.message };
    }
  });

  try {
    for (const [index, entry] of entries.entries()) {
      const { id, label, provider, model, reasoningEffort, quantization, mode } = entry;
      const { html, error } = await inputs[index];
      const folder = join(directory, id);
      const run = { id, label, provider, model, reasoningEffort, quantization, mode, hasOriginal: false };
      try {
        if (error) throw new Error(error);
        await mkdir(folder, { recursive: true });
        await writeFile(join(folder, 'original.html'), html);
        run.hasOriginal = true;
        if (!browser) {
          browser = await launchChrome();
          environment.browser = browser.product;
          compare = await makePixelComparator(browser);
        }
        console.log(`[${label}] Testing ${mode === 'css' ? 'CSS declarations' : 'class tokens'}…`);
        Object.assign(run, await benchmark(browser, compare, html, entry, folder, (progress) => console.log(`[${label}] ${progress}`)));
        const score = run.percent == null ? 'no score' : `${run.percent.toFixed(2)}% removable (${run.removed}/${run.total})`;
        console.log(`[${label}] ${score} · ${run.status}`);
      } catch (failure) {
        Object.assign(run, { status: 'error', error: failure.message });
        console.error(`[${label}] ${run.error}`);
      }
      runs.push(run);
      await writeReport(directory, { version: 1, task, environment, states, runs });
    }
  } finally {
    await browser?.close();
  }
  console.log(`Report: ${join(directory, 'report.html')}`);
  if (runs.some((run) => run.status !== 'scored')) process.exitCode = 1;
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
