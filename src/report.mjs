import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);
const rate = (value) => value == null ? '—' : `${value.toFixed(2)}%`;
const modeName = { css: 'CSS declarations', classes: 'Class tokens' };
const checkName = {
  heading: 'Heading', date: 'Date', location: 'Location', action: 'Reserve action', details: 'Details',
  initiallyClosed: 'Closed by default', expandedContent: 'Expanded text', viewport: 'Viewport meta',
  fits: 'No horizontal overflow', layout: 'Responsive date placement', selfContained: 'Self-contained HTML',
  hover: 'Visible hover', focus: 'Visible focus',
};

function row(run, rank) {
  const { label, model, reasoningEffort, quantization, status, mode, removed, total, percent, removedBytes, bytePercent, seconds } = run;
  return `<tr>
    <td>${rank ?? '—'}</td>
    <th scope="row"><a href="#${run.id}">${escape(label)}</a><small>${escape([model, reasoningEffort].filter(Boolean).join(' · '))}</small></th>
    <td><strong>${rate(percent)}</strong></td>
    <td>${total == null ? '—' : `${removed} / ${total}`}</td>
    <td>${removedBytes == null ? '—' : `${removedBytes} B · ${rate(bytePercent)}`}</td>
    <td>${escape(quantization ?? '—')}</td>
    <td>${escape(modeName[mode])}</td><td>${escape(status)}</td>
    <td>${seconds == null ? '—' : `${seconds.toFixed(1)} s`}</td>
  </tr>`;
}

function runDetails(run, states) {
  const checkList = Object.entries(run.checks ?? {}).map(([id, passed]) => (
    `<li>${escape(checkName[id] || id)} <strong>${passed ? '✓' : '✗'}</strong></li>`
  )).join('');
  const deletions = run.deletions?.map(({ source, label, value }) =>
    `<li>Source ${source} ${escape(label)} <code>${escape(value)}</code></li>`).join('');
  const screenshots = run.total == null ? '' : states.map(({ id, width, height }) => `<details>
    <summary>${escape(id)} · ${width} × ${height} baseline viewport</summary>
    <div class="screens">
      <figure><figcaption>Original</figcaption><a href="${run.id}/before-${id}.png"><img loading="lazy" src="${run.id}/before-${id}.png" alt="Original ${id} screenshot"></a></figure>
      <figure><figcaption>Trimmed</figcaption><a href="${run.id}/after-${id}.png"><img loading="lazy" src="${run.id}/after-${id}.png" alt="Trimmed ${id} screenshot"></a></figure>
    </div>
  </details>`).join('');
  return `<section id="${run.id}">
    <h2>${escape(run.label)}</h2>
    ${run.error ? `<p>${escape(run.error)}</p>` : ''}
    ${run.hasOriginal ? `<p><a download href="${run.id}/original.html">Download original HTML</a>${run.total == null ? '' : ` · <a download href="${run.id}/trimmed.html">Download trimmed HTML</a>`}</p>` : ''}
    ${checkList ? `<details><summary>Task checks</summary><ul>${checkList}</ul></details>` : ''}
    ${screenshots}
    ${deletions ? `<details><summary>Removed code (${run.removed})</summary><ul>${deletions}</ul></details>` : ''}
  </section>`;
}

function markup(report) {
  const { runs, states, environment, task } = report;
  const ordered = [...runs].sort((a, b) => a.mode.localeCompare(b.mode) ||
    (a.status === 'scored' ? a.percent : Infinity) - (b.status === 'scored' ? b.percent : Infinity));
  const ranks = new Map();
  const rows = ordered.map((run) => {
    if (run.status !== 'scored') return row(run);
    const previous = ranks.get(run.mode);
    const next = {
      position: (previous?.position ?? 0) + 1,
      rank: previous?.percent === run.percent ? previous.rank : (previous?.position ?? 0) + 1,
      percent: run.percent,
    };
    ranks.set(run.mode, next);
    return row(run, next.rank);
  }).join('');
  return `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Frontend Redundancy Bench</title>
<link rel="icon" href="data:,">
<style>
  body{font:1rem/1.5 system-ui,sans-serif;color:#14243a;margin:0}
  main{max-width:68rem;margin:auto;padding:clamp(1.25rem,5vw,4rem)}
  h1{font-size:clamp(2rem,4vw,3rem);line-height:1.1;margin:0 0 .75rem;letter-spacing:-.04em}
  h2{margin-bottom:.4rem} a{color:#21539c} small{display:block;color:#4b5c72}
  table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
  th,td{text-align:left;padding:.65rem .8rem .65rem 0;border-bottom:1px solid #dfe5ec;white-space:nowrap}
  .scroll{overflow:auto} details{margin:.5rem 0} summary{cursor:pointer}
  .screens{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr));gap:1rem}
  figure{margin:.5rem 0} img{max-width:100%;height:auto} code{overflow-wrap:anywhere;white-space:pre-wrap}
</style>
<main>
  <h1>Frontend Redundancy Bench</h1>
  <p>${escape(task.id)} · ${escape(environment.browser || 'Browser unavailable')} · ${escape(environment.platform)} · <a href="report.json">JSON</a></p>
  <p>The lowest percentage of removable units ranks first within each mode. Every retained deletion preserves all tested screenshots pixel for pixel.</p>
  <div class="scroll" tabindex="0" role="region" aria-label="Benchmark results">
    <table><thead><tr><th>Rank</th><th>Run</th><th>Units removed</th><th>Removed / total</th><th>Bytes removed</th><th>Quantization</th><th>Mode</th><th>Status</th><th>Analysis</th></tr></thead>
    <tbody>${rows}</tbody></table>
  </div>
  ${ordered.map((run) => runDetails(run, states)).join('')}
</main></html>\n`;
}

export async function writeReport(directory, report) {
  await Promise.all([
    writeFile(join(directory, 'report.json'), JSON.stringify(report, null, 2) + '\n'),
    writeFile(join(directory, 'report.html'), markup(report)),
  ]);
}
