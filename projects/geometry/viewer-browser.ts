import { embedded, find } from '../../src/model-viewer/stage.ts';
import { messageOf } from '../../src/project.ts';
import { createGeometryStage, dispose, outputObjects } from './draw.ts';
import type { ViewerData, ViewerNode } from './viewer.ts';

const data = embedded<ViewerData>('#geometry-data');
const list = find('#list'), status = find('#status'), title = find('#title'), summary = find('#summary'), downloads = find('#downloads');
const viewport = find('#viewport');
find('#notices').textContent = data.notices.join('\n');
const view = createGeometryStage(viewport, '3D geometry. Drag to orbit, scroll to zoom, or use arrow keys to rotate.');
let selected: ViewerNode | undefined, sequence = 0;

find('#fit').addEventListener('click', view.fit);

function link(href: string, text: string, name: string) {
  const anchor = document.createElement('a');
  anchor.href = href; anchor.textContent = text; anchor.setAttribute('download', name);
  return anchor;
}

function drawList() {
  list.replaceChildren();
  for (const node of data.nodes) {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'item'; button.setAttribute('aria-pressed', String(node === selected));
    const name = document.createElement('span');
    name.textContent = node.label;
    if (node.cache) {
      const badge = document.createElement('span');
      badge.className = 'cache ' + node.cache; badge.textContent = node.cache === 'hit' ? 'cache hit' : 'ran';
      name.append(badge);
    }
    const detail = document.createElement('small');
    detail.textContent = node.group ? `${node.group} · ${node.id}` : `${node.starter} · ${node.id}`;
    button.append(name, detail);
    button.addEventListener('click', () => { location.hash = 'node=' + encodeURIComponent(node.id); });
    list.append(button);
  }
}

async function select(node: ViewerNode) {
  selected = node; const current = ++sequence;
  drawList();
  title.textContent = node.group && node.group !== node.label ? `${node.label} · ${node.group}` : node.label;
  summary.replaceChildren();
  downloads.replaceChildren();
  const items = document.createElement('ul');
  for (const output of node.outputs) {
    const item = document.createElement('li');
    item.textContent = `${output.socket}: ${output.description}`;
    items.append(item);
    const stem = `${node.id}-${output.socket.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    downloads.append(link(output.glbPath, `${output.socket} GLB`, stem + '.glb'));
    if (output.sidecarPath) downloads.append(link(output.sidecarPath, `${output.socket} sidecar`, stem + '.geometry.json'));
  }
  if (node.receipt) downloads.append(link(node.receipt, 'Receipt', `${node.id}.geometry-nodes.receipt.json`));
  if (node.generationReceipt) downloads.append(link(node.generationReceipt, 'Generation receipt', `${node.id}.generation.receipt.json`));
  const facts = document.createElement('p');
  facts.textContent = node.cacheKey ? `Cache ${node.cache} · key ${node.cacheKey.slice(0, 16)}…` : 'Committed starter geometry';
  summary.append(items, facts);
  view.clear();
  status.textContent = 'Loading geometry…';
  try {
    const root = await outputObjects(node.outputs.map(output => ({
      glb: Uint8Array.from(atob(output.glb), c => c.charCodeAt(0)).buffer, sidecar: output.sidecar, material: output.material,
    })));
    if (current !== sequence) { dispose(root); return; }
    const { empty } = view.show(root);
    status.textContent = empty ? 'This node produced empty geometry.'
      : node.outputs.some(output => output.material) ? 'Plain colour on a ball. The pattern appears on a mesh after Set Material and Bake Maps.' : '';
  } catch (error) {
    if (current === sequence) status.textContent = `Unable to display the geometry: ${messageOf(error)}`;
  }
}

function fromHash() {
  const id = decodeURIComponent(/(?:^#|&)node=([^&]+)/.exec(location.hash)?.[1] ?? '');
  return data.nodes.find(node => node.id === id);
}
window.addEventListener('hashchange', () => { const node = fromHash(); if (node) void select(node); });
drawList();
const initial = fromHash() ?? [...data.nodes].reverse().find(node => node.group) ?? data.nodes[0];
if (initial) void select(initial);
