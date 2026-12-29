// The comparison page for one batch: a viewer grid with linked cameras and a metrics table.
import type { BatchView } from './server.ts';

const escapeJson = (value: unknown) => JSON.stringify(value).replaceAll('<', '\\u003c');

const style = `
:root { color-scheme: light dark; --ground: #f6f5f1; --surface: #ffffff; --text: #1d211e; --muted: #5d655f;
  --line: #d6d9d3; --accent: #2f6b45; --bad: #a33a2b; font: 15px/1.45 system-ui, sans-serif; }
@media (prefers-color-scheme: dark) { :root { --ground: #121613; --surface: #1b211d; --text: #eef1ec;
  --muted: #a7b2aa; --line: #34403a; --accent: #8fd1a4; --bad: #f08f80; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--ground); color: var(--text); }
header, main { width: min(100% - 32px, 112rem); margin-inline: auto; }
header { display: flex; flex-wrap: wrap; gap: .5rem 1.5rem; align-items: baseline; justify-content: space-between; padding: 1rem 0 .5rem; }
h1 { font-size: 1.35rem; margin: 0; }
header p { margin: 0; color: var(--muted); }
label.link { display: inline-flex; gap: .4rem; align-items: center; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 22rem), 1fr)); gap: 1rem; margin-block: 1rem; }
.card { background: var(--surface); border: 1px solid var(--line); display: flex; flex-direction: column; min-width: 0; }
.card h2 { font-size: .95rem; margin: 0; padding: .6rem .75rem; display: flex; justify-content: space-between; gap: .5rem; }
.card h2 span:last-child { color: var(--muted); font-weight: normal; white-space: nowrap; }
.frame { aspect-ratio: 4 / 3; background: var(--ground); display: grid; place-items: center; color: var(--muted); text-align: center; padding: .5rem; }
.frame iframe { width: 100%; height: 100%; border: 0; display: block; }
.frame.failed { color: var(--bad); }
.card nav { display: flex; flex-wrap: wrap; gap: .25rem 1rem; padding: .5rem .75rem; }
a { color: var(--accent); }
.table { overflow-x: auto; margin-bottom: 2rem; border: 1px solid var(--line); background: var(--surface); }
table { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; }
th, td { padding: .4rem .7rem; text-align: left; border-bottom: 1px solid var(--line); white-space: nowrap; }
thead th { position: sticky; top: 0; background: var(--surface); }
.same { color: var(--muted); }
`;

const script = `
const data = JSON.parse(document.getElementById('batch-data').textContent);
const grid = document.querySelector('.grid');
const summary = document.getElementById('summary');
const linkCameras = document.getElementById('link-cameras');
const table = document.querySelector('table');
const statusText = { pending: 'Waiting', running: 'Baking…', succeeded: 'Ready', failed: 'Failed', cancelled: 'Cancelled', interrupted: 'Interrupted' };
const localPath = path => typeof path === 'string' && path.startsWith('/runs/') ? path : undefined;
const format = value => typeof value === 'number' ? value.toLocaleString(undefined, { maximumFractionDigits: 3 }) : String(value);
const cards = [];
let camera;

function element(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(child => child !== undefined));
  return node;
}

function render(batch) {
  const done = batch.variations.filter(entry => entry.status === 'succeeded').length;
  const failed = batch.variations.filter(entry => entry.status === 'failed').length;
  summary.textContent = done + ' of ' + batch.variations.length + ' variations ready' + (failed ? ', ' + failed + ' failed' : '') +
    (batch.status === 'running' ? ' · baking' : batch.status === 'completed' ? '' : ' · ' + batch.status);
  batch.variations.forEach((entry, index) => {
    let card = cards[index];
    if (!card) {
      card = { status: element('span'), frame: element('div', { className: 'frame' }), nav: element('nav') };
      card.root = element('article', { className: 'card' }, element('h2', {}, element('span', { textContent: (index + 1) + '. ' + entry.label }), card.status), card.frame, card.nav);
      grid.append(card.root);
      cards[index] = card;
    }
    card.status.textContent = statusText[entry.status] ?? entry.status;
    const viewer = localPath(entry.viewer);
    if (entry.status === 'succeeded' && viewer && card.shown !== viewer) {
      card.shown = viewer;
      const frame = element('iframe', { src: viewer, title: 'Viewer for ' + entry.label, loading: 'lazy' });
      frame.addEventListener('load', () => camera && linkCameras.checked && frame.contentWindow.postMessage({ ...camera, type: 'procgen-studio:set-camera' }, location.origin));
      card.frame.replaceChildren(frame);
      const links = [element('a', { href: viewer, target: '_blank', rel: 'noopener', textContent: 'Open viewer' })];
      const receipt = localPath(entry.receipt);
      if (receipt) links.push(element('a', { href: receipt, target: '_blank', rel: 'noopener', textContent: 'Receipt' }));
      links.push(element('a', { href: '/studio?run=' + encodeURIComponent(entry.runId), textContent: 'Use these values' }));
      if (entry.metricsError) links.push(element('span', { className: 'same', textContent: 'Metrics unavailable: ' + entry.metricsError }));
      card.nav.replaceChildren(...links);
    } else if (entry.status !== 'succeeded') {
      card.frame.className = 'frame' + (entry.status === 'failed' ? ' failed' : '');
      card.frame.textContent = entry.status === 'failed' ? entry.error ?? 'The bake failed.' : statusText[entry.status] ?? '';
    } else if (!viewer) {
      card.frame.textContent = 'This project has no viewer.';
    }
  });
  const metricNames = [...new Set(batch.variations.flatMap(entry => Object.keys(entry.metrics ?? {})))];
  const columns = [...batch.axes.map(axis => ({ name: axis.key.slice(axis.key.lastIndexOf('.') + 1), title: axis.label, read: entry => entry.values[axis.key] })),
    ...metricNames.map(name => ({ name, read: entry => entry.metrics?.[name] }))];
  const ready = batch.variations.filter(entry => entry.status === 'succeeded');
  const varies = columns.map(column => new Set(ready.map(entry => JSON.stringify(column.read(entry)))).size > 1);
  const head = element('tr', {}, element('th', { textContent: '#' }), element('th', { textContent: 'Status' }),
    ...columns.map((column, i) => element('th', { textContent: column.name, title: column.title ?? column.name, className: varies[i] ? '' : 'same' })));
  const rows = batch.variations.map((entry, index) => element('tr', {}, element('td', { textContent: String(index + 1) }),
    element('td', { textContent: statusText[entry.status] ?? entry.status }),
    ...columns.map((column, i) => {
      const value = column.read(entry);
      return element('td', { textContent: value === undefined ? '' : format(value), className: varies[i] ? '' : 'same' });
    })));
  table.replaceChildren(element('thead', {}, head), element('tbody', {}, ...rows));
}

window.addEventListener('message', event => {
  if (event.origin !== location.origin || event.data?.type !== 'procgen-studio:camera') return;
  const { position, target } = event.data;
  camera = { position, target };
  if (!linkCameras.checked) return;
  for (const frame of document.querySelectorAll('iframe')) {
    if (frame.contentWindow !== event.source) frame.contentWindow.postMessage({ ...camera, type: 'procgen-studio:set-camera' }, location.origin);
  }
});

render(data);
async function poll(batch) {
  if (batch.status !== 'running') return;
  await new Promise(resolve => setTimeout(resolve, 1500));
  try {
    const response = await fetch('/api/batches/' + encodeURIComponent(batch.id), { cache: 'no-store' });
    if (response.ok) batch = await response.json();
    render(batch);
  } catch {}
  poll(batch);
}
poll(data);
`;

export function comparePage(manifest: BatchView) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Compare variations</title>
<style>${style}</style>
</head>
<body>
<header>
  <div><h1>Compare variations</h1><p id="summary"></p></div>
  <label class="link"><input type="checkbox" id="link-cameras" checked> Link cameras</label>
</header>
<main>
  <section class="grid" aria-label="Variation viewers"></section>
  <section class="table" aria-label="Variation metrics"><table></table></section>
</main>
<script type="application/json" id="batch-data">${escapeJson(manifest)}</script>
<script type="module">${script}</script>
</body>
</html>
`;
}
