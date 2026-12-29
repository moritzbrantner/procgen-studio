type Point = [x: number, z: number];
type Vec3 = [x: number, y: number, z: number];
/** The parts of Asset Tooling's floor plan that Studio draws and measures. Metres, +Y up. */
export type HousePlan = {
  footprint: { width: number; depth: number; outline?: Point[]; enclosedOutline?: Point[] };
  floor?: { tiles?: { translation: Vec3; scale: Vec3 }[] };
  items: { key: string; translation: Vec3; yawDegrees: number; scale?: Vec3 }[];
  porch?: { side?: 'left' | 'right'; supports?: Vec3[] };
  entry?: { threshold?: Vec3 };
  steps: { translation: Vec3 }[];
};
/** The parts of a house request that the pages name. */
export type HouseRequest = { variant: string; set: { entryProfile: string; flooring: string } };

const wallWidths: Record<string, number> = { wall: 2, 'wall-half': 1, 'wall-window': 2, 'wall-door': 2, 'wall-hearth': 3, 'partition-door': 7 };
const ink = { wall: '#3e4136', window: '#397b84', entry: '#af512c', floor: '#e5cda9', porch: '#8b826c' };
const escape = (value: unknown) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function previewPlan(plan: HousePlan, request: HouseRequest, { embedded = false } = {}) {
  const { width, depth } = plan.footprint;
  const outline: Point[] = plan.footprint.outline ?? [
    [-width / 2, -depth / 2], [width / 2, -depth / 2], [width / 2, depth / 2], [-width / 2, depth / 2],
  ];
  const left = Math.min(...outline.map(([x]) => x)) - 1;
  const right = Math.max(...outline.map(([x]) => x)) + 1;
  const bottom = Math.min(...outline.map(([, z]) => z)) - 1;
  const top = Math.max(...outline.map(([, z]) => z)) + 1;

  // Project world +Z toward the top of the sheet, keeping every SVG coordinate in metres.
  const boundary = outline.map(([x, z]) => [x, -z].join(',')).join(' ');
  const tiles = (plan.floor?.tiles ?? []).map(({ translation: [x, , z], scale: [w, , d] }) =>
    `<rect x="${x - w / 2}" y="${-z - d / 2}" width="${w}" height="${d}" fill="${ink.floor}" stroke="#baa283" stroke-width=".015"/>`).join('');
  const walls = plan.items.flatMap(item => {
    const key = item.key.replace('outpost.kit.', '');
    const width = Object.hasOwn(wallWidths, key) ? wallWidths[key] : undefined;
    if (width === undefined) return [];
    const size = width * (item.scale?.[0] ?? 1);
    const angle = item.yawDegrees * Math.PI / 180;
    const dx = Math.cos(angle) * size / 2, dz = -Math.sin(angle) * size / 2;
    const [x, , z] = item.translation;
    const color = key.endsWith('-door') ? ink.entry : key === 'wall-window' ? ink.window : ink.wall;
    return [`<line x1="${x - dx}" y1="${-z + dz}" x2="${x + dx}" y2="${-z - dz}" stroke="${color}" stroke-width=".15"><title>${key}</title></line>`];
  }).join('');
  const supports = (plan.porch?.supports ?? []).map(([x, , z]) =>
    `<rect x="${x - .1}" y="${-z - .1}" width=".2" height=".2" fill="${ink.wall}"><title>Porch post</title></rect>`).join('');
  const threshold = plan.entry?.threshold ?? plan.steps[0]?.translation;
  const entry = threshold ? `<circle cx="${threshold[0]}" cy="${-threshold[2]}" r=".105" fill="${ink.entry}"><title>Entry threshold</title></circle>` : '';
  const legend: [label: string, color: string][] = [['Wall', ink.wall], ['Window', ink.window], ['Doorway', ink.entry]];
  if (tiles) legend.push(['Floor panel', ink.floor]);
  if (supports) legend.push(['Covered footprint', ink.porch]);

  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Outpost house plan</title>
<style>*{box-sizing:border-box}body{max-width:62rem;margin:0 auto;padding:1.2rem;color:#272e25;background:#f8f6f0;font:15px/1.5 system-ui,sans-serif}
header,footer{display:flex;align-items:baseline;gap:.45rem 1rem;flex-wrap:wrap}h1{font-size:1.2rem;margin:0}p{margin:0;color:#525c50}
svg{display:block;width:100%;height:auto;max-height:68vh;margin:1rem auto;background:#f2eee3;border:1px solid #d6d3c7}
footer span{display:inline-flex;align-items:center;gap:.4rem}i{display:inline-block;width:1em;height:.5em}a{color:#315744}footer a{margin-left:auto}</style>
<header><h1>Floor plan</h1><p>${escape(request.variant)} · ${escape(request.set.entryProfile)} entry · ${escape(request.set.flooring)} floor</p></header>
<svg role="img" aria-label="Outpost house floor plan, entrance facing up" viewBox="${left} ${-top} ${right - left} ${top - bottom}">
<polygon points="${boundary}" fill="#f3ebd9" stroke="${ink.porch}" stroke-width=".04" stroke-dasharray=".16 .09"/>
${tiles}${walls}${supports}${entry}</svg>
<footer>${legend.map(([label, color]) => `<span><i style="background:${color}"></i>${label}</span>`).join('')}
${embedded ? '' : '<a href="workflow.html">Edit workflow</a>'}</footer></html>`;
}
