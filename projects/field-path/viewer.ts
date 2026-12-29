// A self-contained page for one generated field-path layout: the composed image, the grid of piece ids with its pins,
// and what replays it.
import type { Evaluation } from './producer.ts';
import type { Pin } from './catalog.ts';
import type { SolverStats } from './wfc.ts';

type Checkout = { revision: string | null; dirty: boolean | null };
/** `layout.json` of a run: the solved grid, what it was asked for, and what made it. */
export type Layout = {
  width: number; height: number; size: number; grid: string[][]; pins: Pin[]; seed: string; variant: string;
  stats: SolverStats; evaluation: Evaluation; kernel: Checkout & { sha256: string }; producer: Checkout;
};

const escape = (value: unknown) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const short = (value: unknown) => (typeof value === 'string' ? value.slice(0, 12) : 'unknown');

export function buildLayoutViewer({ png, layout }: { png: Uint8Array; layout: Layout }): string {
  const { width, height, grid, pins, seed, variant, stats, kernel, producer, evaluation, size } = layout;
  const pinned = new Set(pins.map(pin => `${pin.x},${pin.y}`));
  const cells = grid.flatMap((row, y) => row.map((id, x) => {
    const pin = pinned.has(`${x},${y}`);
    return `<span class="cell${pin ? ' pin' : ''}" title="(${x}, ${y}) ${escape(id)}${pin ? ' · pinned' : ''}">${escape(id.slice(5))}</span>`;
  })).join('');
  const rows = grid.map((row, y) => `<tr><th scope="row">${y}</th>${row.map((id, x) =>
    `<td${pinned.has(`${x},${y}`) ? ' class="pin"' : ''}>${escape(id)}</td>`).join('')}</tr>`).join('');
  const facts = [
    ['Grid', `${width} × ${height} tiles, ${size} px each`],
    ['Appearance', variant],
    ['Layout seed', seed],
    ['Pins', pins.length ? pins.map(pin => `${pin.tile} at (${pin.x}, ${pin.y})`).join(', ') : 'none'],
    ['Boundary', 'closed: border cells keep their outward edges as field'],
    ['Solver', `${stats.attempts} attempt${stats.attempts === 1 ? '' : 's'}, ${stats.observations} observations, ${stats.propagationSteps} propagation steps`],
    ['Evaluator', `${evaluation.connections} path connections, ${evaluation.mismatches.length} mismatches, ${evaluation.openEdges.length} open edges`],
    ['Kernel', `wfc-simple-tiled ${short(kernel.sha256)} · rust-kernels ${short(kernel.revision)}${kernel.dirty ? ' (modified)' : ''}`],
    ['Producer', `Asset Tooling ${short(producer.revision)}${producer.dirty ? ' (modified)' : ''} · recipe.field-path.composition@1`],
  ].map(([term, value]) => `<dt>${escape(term)}</dt><dd>${escape(value)}</dd>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Field-path layout</title><style>
*{box-sizing:border-box}body{margin:0;background:#f4f3ef;color:#202b27;font:15px system-ui,sans-serif}header{display:flex;gap:1rem;align-items:center;flex-wrap:wrap;padding:.8rem 1rem;background:#fff;border-bottom:1px solid #d5dad5}h1{font-size:1.1rem;margin:0}header p{margin:0;color:#52605a;flex:1}button,a{font:inherit;color:#253b32;background:#fff;border:1px solid #aebdb4;border-radius:.35rem;padding:.45rem .7rem;cursor:pointer;text-decoration:none}button[aria-pressed=true]{background:#244a3a;color:#fff;border-color:#244a3a}button:focus-visible,a:focus-visible{outline:3px solid #c36b27;outline-offset:2px}
main{display:grid;grid-template-columns:minmax(0,1fr) 24rem;gap:1rem;padding:1rem}figure{margin:0;position:relative;align-self:start;justify-self:center;width:min(100%,calc((100dvh - 6rem) * ${width / height}))}figure img{display:block;width:100%;height:auto;image-rendering:auto;border-radius:.25rem;box-shadow:0 1px 4px #0003}.overlay{position:absolute;inset:0;display:grid;grid-template-columns:repeat(${width},1fr);grid-template-rows:repeat(${height},1fr)}.overlay[hidden]{display:none}.cell{display:flex;align-items:flex-start;justify-content:flex-start;padding:.2rem;border:1px solid #fff8;color:#fff;font:600 .75rem ui-monospace,monospace;text-shadow:0 0 3px #000}.cell.pin{border:3px solid #f2b53a}
aside{background:#fff;border:1px solid #d5dad5;border-radius:.35rem;padding:1rem;align-self:start}dl{margin:0;display:grid;grid-template-columns:auto 1fr;gap:.35rem .8rem}dt{font-weight:600}dd{margin:0;overflow-wrap:anywhere}.table{overflow-x:auto;margin-top:1rem}table{border-collapse:collapse;font:.8rem ui-monospace,monospace}th,td{border:1px solid #d5dad5;padding:.2rem .35rem}td.pin{background:#f8e2b3}caption{text-align:left;font:600 .9rem system-ui,sans-serif;margin-bottom:.3rem}
@media(max-width:800px){main{grid-template-columns:minmax(0,1fr)}}[data-embedded] header,[data-embedded] aside{display:none}[data-embedded] main{display:block;padding:0}[data-embedded] figure{width:min(100%,calc(100dvh * ${width / height}));margin:auto}
</style></head><body><header><h1>Field-path layout</h1><p>${escape(`${width} × ${height} · seed ${seed} · ${variant}`)}</p>
<button id="grid-toggle" type="button" aria-pressed="false">Show tile codes</button><a href="layout.png" download="field-path-layout.png">Download image</a><a href="layout.json" download="field-path-layout.json">Download layout</a></header>
<main><figure><img id="layout" alt="${escape(`Composed ${width} by ${height} field-path layout`)}" width="${width * size}" height="${height * size}" src="data:image/png;base64,${Buffer.from(png).toString('base64')}"><div class="overlay" id="overlay" hidden>${cells}</div></figure>
<aside><dl>${facts}</dl><div class="table"><table><caption>Tile grid (pins highlighted)</caption><thead><tr><th scope="col">y \\ x</th>${(grid[0] ?? []).map((_, x) => `<th scope="col">${x}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div></aside></main>
<script>if(window.parent!==window)document.documentElement.dataset.embedded='comparison';const b=document.getElementById('grid-toggle'),o=document.getElementById('overlay');b.addEventListener('click',()=>{const on=b.getAttribute('aria-pressed')!=='true';b.setAttribute('aria-pressed',String(on));o.hidden=!on;});</script></body></html>`;
}
