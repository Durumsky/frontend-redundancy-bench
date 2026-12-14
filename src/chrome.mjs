import { spawn } from 'node:child_process';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

async function chromePath() {
  const paths = process.platform === 'darwin'
    ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']
    : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  if (process.platform === 'win32') {
    for (const root of [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]) {
      if (root) paths.push(join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    }
  }
  if (process.env.CHROME_PATH) paths.unshift(process.env.CHROME_PATH);
  for (const path of paths) {
    try { await access(path); return path; } catch { /* Try the next location. */ }
  }
  throw new Error('Chrome/Chromium not found. Set CHROME_PATH to its executable.');
}

class DevTools {
  #id = 0;
  #pending = new Map();
  #listeners = new Set();

  constructor(socket) {
    this.socket = socket;
    socket.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data);
      if (message.id) this.#pending.get(message.id)?.(message);
      else for (const listen of this.#listeners) listen(message);
    });
    socket.addEventListener('close', () => {
      for (const finish of this.#pending.values()) finish({ error: { message: 'Chrome closed.' } });
    });
  }

  onEvent(listen) {
    this.#listeners.add(listen);
    return () => this.#listeners.delete(listen);
  }

  send(method, params = {}, sessionId) {
    return new Promise((resolve, reject) => {
      const id = ++this.#id;
      const finish = ({ result, error }) => {
        clearTimeout(timer);
        this.#pending.delete(id);
        if (error) reject(new Error(`${method}: ${error.message}`));
        else resolve(result);
      };
      const timer = setTimeout(() => finish({ error: { message: 'timed out' } }), 20_000);
      this.#pending.set(id, finish);
      try { this.socket.send(JSON.stringify({ id, method, params, sessionId })); }
      catch (error) { finish({ error }); }
    });
  }

  async tab() {
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    const send = (method, params) => this.send(method, params, sessionId);
    return {
      send,
      onEvent: (listen) => this.onEvent((event) => {
        if (event.sessionId === sessionId) listen(event);
      }),
      close: () => this.send('Target.closeTarget', { targetId }),
      async evaluate(fn, ...args) {
        const expression = `(${fn.toString()})(...${JSON.stringify(args)})`;
        const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
        if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
        return result.result.value;
      },
    };
  }
}

async function connect(profile, child) {
  for (let count = 0; count < 200; count++) {
    if (child.exitCode !== null || child.signalCode !== null) break;
    const active = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '');
    const [port, path] = active.trim().split('\n');
    if (port && path) {
      const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`);
      await new Promise((resolve, reject) => {
        socket.addEventListener('open', resolve, { once: true });
        socket.addEventListener('error', () => reject(new Error('Cannot connect to Chrome DevTools.')), { once: true });
      });
      return new DevTools(socket);
    }
    await delay(100);
  }
  throw new Error('Chrome did not start. Check CHROME_PATH and that Chrome can run as your user.');
}

async function startChrome(executable) {
  const profile = await mkdtemp(join(tmpdir(), 'frontend-bench-chrome-'));
  const child = spawn(executable, [
    '--headless', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--force-color-profile=srgb', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let diagnostics = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { diagnostics = (diagnostics + chunk).slice(-4096); });
  let spawnError;
  child.on('error', (error) => { spawnError = error; });
  const exited = new Promise((resolve) => child.once('close', resolve));
  const close = async () => {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      child.kill();
      await Promise.race([exited, delay(3000, undefined, { ref: false })]);
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      await exited;
    }
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  };
  try {
    const cdp = await connect(profile, child);
    const { product } = await cdp.send('Browser.getVersion');
    return { product, tab: () => cdp.tab(), close: async () => { cdp.socket.close(); await close(); } };
  } catch (error) {
    await close();
    if (spawnError) throw spawnError;
    const lastLine = diagnostics.trim().split('\n').at(-1);
    throw new Error([error.message, lastLine].filter(Boolean).join(' '));
  }
}

export async function launchChrome() {
  const executable = await chromePath();
  try {
    return await startChrome(executable);
  } catch {
    // A cold CI runner can time out on its first browser process.
    return await startChrome(executable);
  }
}
