import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

export const prompt = await readFile(new URL('../tasks/event-card.txt', import.meta.url), 'utf8');
export const task = { id: 'event-card-v1', promptSha256: createHash('sha256').update(prompt).digest('hex') };

// Viewports and interaction targets are held constant across submissions.
export const states = [
  { id: 'desktop', width: 1280, height: 900 },
  { id: 'mobile', width: 390, height: 844 },
  { id: 'hover', width: 1280, height: 900, hover: '#reserve' },
  { id: 'focus', width: 1280, height: 900, focus: '#reserve' },
  { id: 'expanded', width: 1280, height: 900, expanded: true },
  { id: 'mobile-expanded', width: 390, height: 844, expanded: true },
  { id: 'summary-hover', width: 1280, height: 900, hover: '#packing summary' },
  { id: 'summary-focus', width: 1280, height: 900, focus: '#packing summary' },
];

export function inspectTask() {
  const normalize = (text) => text.replace(/\s+/g, ' ').trim();
  const visible = (el) => el && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  const textIs = (el, text) => !!visible(el) && normalize(el.innerText) === text;
  const reserve = document.querySelector('#reserve');
  const packing = document.querySelector('details#packing');
  const heading = [...document.querySelectorAll('h1,h2,h3')].find((el) => textIs(el, 'Night at the Observatory'));
  const badge = [...document.body.querySelectorAll('*')].find((el) => textIs(el, '18 OCT'));
  const headingBox = heading?.getBoundingClientRect();
  const badgeBox = badge?.getBoundingClientRect();
  const layout = !!headingBox && !!badgeBox && (innerWidth <= 480
    ? headingBox.bottom <= badgeBox.top || badgeBox.bottom <= headingBox.top
    : headingBox.right <= badgeBox.left || badgeBox.right <= headingBox.left);
  const text = normalize(document.body.innerText);
  const initiallyClosed = !!packing && !packing.open && !text.includes('Bring a warm layer and a red torch.');
  let expandedContent = false;
  if (packing) {
    const wasOpen = packing.open;
    packing.open = true;
    expandedContent = normalize(packing.innerText).includes('Bring a warm layer and a red torch.');
    packing.open = wasOpen;
  }
  return {
    heading: !!heading,
    date: text.includes('18 OCT'),
    location: text.includes('North Ridge Observatory'),
    action: reserve?.matches('button:not(:disabled),a[href]') === true && textIs(reserve, 'Reserve a seat'),
    details: textIs(packing?.querySelector('summary'), 'What to bring'),
    initiallyClosed,
    expandedContent,
    viewport: /width\s*=\s*device-width/i.test(document.querySelector('meta[name=viewport]')?.content ?? ''),
    fits: document.documentElement.scrollWidth <= innerWidth,
    layout,
    selfContained: !document.querySelector('script,link[rel~=stylesheet],iframe,object,embed,meta[http-equiv=refresh i]'),
  };
}
