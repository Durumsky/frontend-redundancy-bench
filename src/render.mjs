import { setTimeout as delay } from 'node:timers/promises';
import { inspectTask } from './task.mjs';

const pageUrl = 'http://benchmark.invalid/';
const policy = [
  "default-src 'none'", "style-src 'unsafe-inline'", 'img-src data:', 'font-src data:',
  "base-uri 'none'", "form-action 'none'", 'sandbox allow-same-origin',
].join('; ');

async function load(tab, html) {
  const body = Buffer.from(html).toString('base64');
  tab.onEvent(({ method, params }) => {
    if (method !== 'Fetch.requestPaused') return;
    const { requestId, request, resourceType } = params;
    const answer = request.url === pageUrl && resourceType === 'Document'
      ? tab.send('Fetch.fulfillRequest', {
        requestId, responseCode: 200, body,
        responseHeaders: [
          { name: 'Content-Type', value: 'text/html; charset=utf-8' },
          { name: 'Content-Security-Policy', value: policy },
        ],
      })
      : tab.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
    answer.catch(() => {}); // The target may be closed during a pending request.
  });
  await tab.send('Page.enable');
  await tab.send('Network.enable');
  const blocked = new Set();
  tab.onEvent(({ method, params }) => {
    if (method === 'Network.loadingFailed' && params.blockedReason === 'csp') blocked.add(params.type);
  });
  await tab.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  const { errorText } = await tab.send('Page.navigate', { url: pageUrl });
  if (errorText) throw new Error(errorText);
  for (let count = 0; count < 60; count++) {
    try {
      if (await tab.evaluate(() => document.readyState === 'complete' && location.hostname === 'benchmark.invalid')) {
        await tab.evaluate(async () => { await document.fonts.ready; });
        return blocked;
      }
    } catch { /* Chrome may swap the execution context during navigation. */ }
    await delay(50);
  }
  throw new Error('Generated HTML failed to load.');
}

function installHarness(mode) {
  const pairs = [];
  for (const element of document.querySelectorAll(mode === 'css' ? 'style,[style]' : '[class]')) {
    if (mode === 'classes') pairs.push([element, 'class']);
    else {
      if (element.localName === 'style' && element.sheet) pairs.push([element, 'sheet']);
      if (element.hasAttribute('style')) pairs.push([element, 'style']);
    }
  }
  const freeze = document.createElement('style');
  freeze.textContent = '*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important;caret-color:transparent!important}';
  document.head.append(freeze);
  const packing = document.querySelector('details#packing');
  const initiallyOpen = packing?.open;

  globalThis.bench = {
    sources: pairs.map(([node, kind]) => ({
      kind,
      label: node.id ? `#${node.id}` : `<${node.localName}>`,
      text: kind === 'sheet' ? node.textContent : node.getAttribute(kind),
    })),
    replace(index, text) {
      const [node, kind] = pairs[index];
      if (kind === 'sheet') node.textContent = text;
      else node.setAttribute(kind, text);
    },
    prepare({ expanded, focus }) {
      if (packing) packing.open = !!expanded;
      if (focus) document.querySelector(focus)?.focus({ preventScroll: true });
      else document.activeElement?.blur();
      window.scrollTo(0, 0);
    },
    serialize() {
      freeze.remove();
      if (packing) packing.open = initiallyOpen;
      return '<!doctype html>\n' + document.documentElement.outerHTML + '\n';
    },
  };
  return bench.sources;
}

export async function makeRenderer(browser, html, mode) {
  const tab = await browser.tab();
  try {
    const blocked = await load(tab, html);
    await tab.send('DOM.enable');
    await tab.send('CSS.enable');
    const { root } = await tab.send('DOM.getDocument', { depth: 0 });
    const nodeIds = new Map();
    for (const selector of ['#reserve', '#packing summary']) {
      const { nodeId } = await tab.send('DOM.querySelector', { nodeId: root.nodeId, selector });
      nodeIds.set(selector, nodeId);
    }
    const checks = {};
    for (const width of [1280, 390]) {
      await resize(width, width === 1280 ? 900 : 844);
      const result = await tab.evaluate(inspectTask);
      for (const [key, ok] of Object.entries(result)) checks[key] = (checks[key] ?? true) && ok;
    }
    checks.selfContained &&= ![...blocked].some((type) => type !== 'Other');
    const sources = await tab.evaluate(installHarness, mode);
    let activeWidth;
    let lastPointer = '';
    let forcedFocus;

    async function resize(width, height) {
      const mobile = width === 390;
      await Promise.all([
        tab.send('Emulation.setDeviceMetricsOverride', {
          width, height, screenWidth: width, screenHeight: height, deviceScaleFactor: 1, mobile,
        }),
        tab.send('Emulation.setTouchEmulationEnabled', { enabled: mobile }),
      ]);
    }

    return {
      checks, sources, close: tab.close,
      replace: (index, css) => tab.evaluate((number, value) => bench.replace(number, value), index, css),
      serialize: () => tab.evaluate(() => bench.serialize()),
      async capture(state) {
        if (state.width !== activeWidth) {
          await resize(state.width, state.height);
          activeWidth = state.width;
        }
        await tab.evaluate((testState) => bench.prepare(testState), state);
        if (state.focus !== forcedFocus) {
          const previous = nodeIds.get(forcedFocus);
          const next = nodeIds.get(state.focus);
          if (previous) await tab.send('CSS.forcePseudoState', { nodeId: previous, forcedPseudoClasses: [] });
          if (next) await tab.send('CSS.forcePseudoState', { nodeId: next, forcedPseudoClasses: ['focus', 'focus-visible'] });
          forcedFocus = state.focus;
        }
        const pointer = state.hover ? await tab.evaluate((selector) => {
          const box = document.querySelector(selector)?.getBoundingClientRect();
          return box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : { x: 0, y: 0 };
        }, state.hover) : { x: -1, y: -1 };
        const key = `${pointer.x},${pointer.y}`;
        if (key !== lastPointer) {
          await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...pointer });
          lastPointer = key;
        }
        const { cssContentSize } = await tab.send('Page.getLayoutMetrics');
        const width = Math.max(state.width, Math.ceil(cssContentSize.width));
        const height = Math.max(state.height, Math.ceil(cssContentSize.height));
        if (width > 2500 || height > 5000) return null;
        const { data } = await tab.send('Page.captureScreenshot', {
          format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 },
        });
        return data;
      },
    };
  } catch (error) {
    await tab.close();
    throw error;
  }
}

export async function makePixelComparator(browser) {
  const tab = await browser.tab();
  return async (baseline, current, key) => {
    if (!current) return false;
    if (baseline === current) return true;
    // Compare decoded RGBA when PNG encodings differ.
    return tab.evaluate(async (original, candidate, id) => {
      async function decode(data) {
        const blob = await (await fetch(`data:image/png;base64,${data}`)).blob();
        const bitmap = await createImageBitmap(blob);
        const { width, height } = bitmap;
        const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
        context.drawImage(bitmap, 0, 0);
        bitmap.close();
        const { data: pixels } = context.getImageData(0, 0, width, height);
        return { width, height, rgba: new Uint32Array(pixels.buffer) };
      }
      globalThis.originalPixels ??= new Map();
      if (!originalPixels.has(id)) originalPixels.set(id, await decode(original));
      const a = originalPixels.get(id);
      const b = await decode(candidate);
      return a.width === b.width && a.height === b.height && a.rgba.every((pixel, i) => pixel === b.rgba[i]);
    }, baseline, current, key);
  };
}
