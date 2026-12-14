import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { prompt } from './task.mjs';

const exec = promisify(execFile);
const timeout = 12 * 60_000;

async function codex({ model, reasoningEffort }) {
  const directory = await mkdtemp(join(tmpdir(), 'frontend-bench-codex-'));
  try {
    const output = join(directory, 'answer.txt');
    const args = ['exec', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config',
      '--sandbox', 'read-only', '--output-last-message', output];
    if (model) args.push('--model', model);
    if (reasoningEffort) args.push('-c', `model_reasoning_effort=${JSON.stringify(reasoningEffort)}`);
    const child = exec(process.env.CODEX_BIN || 'codex', [...args, prompt], {
      cwd: directory, timeout, maxBuffer: 8 * 1024 * 1024,
    });
    child.child.stdin.end();
    await child;
    return await readFile(output, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Install the Codex CLI and run codex login first.');
    // Codex can include prompts and connection details in its logs.
    const detail = error.stderr?.match(/^ERROR:.*$/gm)?.at(-1)?.slice(0, 300);
    throw new Error(detail || `Codex generation failed (${error.signal || error.code || 'missing output'}).`);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function compatible({ baseUrl, apiKeyEnv, model, reasoningEffort }) {
  const endpoint = new URL(`${baseUrl.replace(/\/+$/, '')}/chat/completions`);
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password) {
    throw new Error('baseUrl must be an HTTP(S) URL without embedded credentials.');
  }
  const headers = { 'content-type': 'application/json' };
  if (apiKeyEnv) {
    const key = process.env[apiKeyEnv];
    if (!key) throw new Error(`Missing environment variable ${apiKeyEnv}.`);
    headers.authorization = `Bearer ${key}`;
  }
  const response = await fetch(endpoint, {
    method: 'POST', headers, redirect: 'error', signal: AbortSignal.timeout(timeout),
    body: JSON.stringify({
      model, messages: [{ role: 'user', content: prompt }], stream: false, reasoning_effort: reasoningEffort,
    }),
  });
  if (!response.ok) throw new Error(`Model endpoint returned HTTP ${response.status}.`);
  const { choices } = await response.json();
  return choices?.[0]?.message?.content;
}

export async function generate(entry) {
  let answer;
  switch (entry.provider) {
    case 'file': answer = entry.html ?? await readFile(entry.file, 'utf8'); break;
    case 'codex': answer = await codex(entry); break;
    case 'openai-compatible': answer = await compatible(entry); break;
    default: throw new Error(`Unknown provider ${entry.provider}.`);
  }
  const html = typeof answer === 'string' && answer.match(/<!doctype\s+html\s*>[\s\S]*?<\/html\s*>/i)?.[0];
  if (!html) throw new Error('Expected a complete <!doctype html> document ending in </html>.');
  return html;
}
