import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const demoFile = (name) => fileURLToPath(new URL(`../fixtures/${name}.html`, import.meta.url));

export async function getEntries(options, files) {
  const mode = options.classes ? 'classes' : 'css';
  let entries;
  if (options.config) {
    const path = resolve(options.config);
    entries = JSON.parse(await readFile(path, 'utf8')).models;
    if (!Array.isArray(entries) || !entries.length) throw new Error('Config must contain a nonempty models array.');
    entries = entries.map((entry) => ({ ...entry, file: entry.file ? resolve(dirname(path), entry.file) : undefined }));
  } else if (files.length) {
    entries = files.map((file) => ({ label: file, file, provider: 'file' }));
  } else {
    const control = await readFile(demoFile('control'), 'utf8');
    entries = [
      { label: 'CSS control', html: control, mode: 'css' },
      { label: 'CSS with extra declarations', mode: 'css', html: control
        .replace('</style>', '  .never-used { color: red; padding: 400px; }\n  </style>')
        .replace('background: #193969;', 'background: red; background: #193969;') },
      { label: 'Utility class tokens', mode: 'classes', html: control
        .replace('class="panel"', 'class="panel panel unused-class"') },
    ].map((entry) => ({ provider: 'file', ...entry }));
  }
  return entries.map((entry, index) => {
    const { label, provider, file, model, baseUrl, reasoningEffort, quantization, apiKeyEnv, html } = entry;
    if (typeof label !== 'string' || !label.trim()) throw new Error(`Model ${index + 1} needs a label.`);
    if (provider === 'file' && typeof file !== 'string' && typeof html !== 'string') throw new Error(`${label} needs a file.`);
    if (provider === 'openai-compatible' && (typeof model !== 'string' || typeof baseUrl !== 'string')) {
      throw new Error(`${label} needs model and baseUrl.`);
    }
    if (!['file', 'codex', 'openai-compatible'].includes(provider)) throw new Error(`${label} has an unknown provider.`);
    if (!['css', 'classes'].includes(entry.mode ?? mode)) throw new Error(`${label} needs mode "css" or "classes".`);
    if ([model, reasoningEffort, apiKeyEnv].some((value) => value != null && typeof value !== 'string')) {
      throw new Error(`${label} has a model, reasoningEffort or apiKeyEnv that is not a string.`);
    }
    if (quantization !== undefined && (typeof quantization !== 'string' || !quantization.trim())) {
      throw new Error(`${label} needs a nonempty quantization string or no quantization field.`);
    }
    return {
      id: `run-${index + 1}`, label, provider, file, model, baseUrl, reasoningEffort,
      quantization: quantization?.trim(), apiKeyEnv, html, mode: entry.mode ?? mode,
    };
  });
}
