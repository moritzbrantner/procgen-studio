// The page of one Worldgen run: the minimap, the heightfield and the routes over the minimap, on the same grid. The images
// and routes.json stay the producer's files beside the page; only the route lines are drawn into it.
import { outputs } from './catalog.ts';
import { countPosesOnMap, type World } from './world.ts';

const escape = (value: unknown) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const line = (points: (readonly [x: number, z: number])[]) => points.map(([x, z]) => `${x.toFixed(1)},${z.toFixed(1)}`).join(' ');
const metres = (value: number) => value.toFixed(1) + ' m';

/** `linkTo` gives the address of one of the run's files. They lie beside the page, unless the run lives in a browser. */
export function buildPlanViewer({ manifest, routes }: World, linkTo = (path: string) => path): string {
  const { request, grid, worldgen, files: { heightfield } } = manifest;
  const { settlements, ways, riverRoute } = routes;
  const { min, max } = grid.bounds, across = max[0] - min[0], down = max[1] - min[1];
  const map = (label: string, content = '') => `<div class="map" data-map><img src="${linkTo(label === 'heightfield' ? 'heightfield.png' : 'minimap.png')}" width="${grid.width}" height="${grid.height}" alt="${escape(`The ${label} of ${request.seed}`)}">${content}<i hidden></i></div>`;
  const flight = riverRoute.poses.map(({ position: [x, , z] }) => [x, z] as const);
  const onMap = countPosesOnMap(routes, grid.bounds);
  const stillAt = (frame: number) => {
    const at = flight[frame];
    if (!at) throw new Error(`The river flight has no frame ${frame}`);
    return at;
  };
  const unit = Math.max(across, down) / 100;
  const overlay = `<svg viewBox="${min[0]} ${min[1]} ${across} ${down}" role="img" aria-label="Settlements, ways and river flight">
${settlements.map(({ kind, centre, radius }) => `<circle class="place" cx="${centre[0].toFixed(1)}" cy="${centre[1].toFixed(1)}" r="${radius.toFixed(1)}"><title>${escape(kind)}</title></circle>`).join('')}
${ways.map(({ kind, width, points }) => `<polyline class="way ${escape(kind)}" points="${line(points)}"><title>${escape(`${kind}, ${width} m wide`)}</title></polyline>`).join('')}
<polyline class="flight" points="${line(flight.filter((_, frame) => frame % 15 === 0 || frame === flight.length - 1))}"><title>River flight</title></polyline>
${riverRoute.stills.map(({ name, frame }) => ({ name, at: stillAt(frame) })).map(({ name, at }) => `<circle class="still" cx="${at[0].toFixed(1)}" cy="${at[1].toFixed(1)}" r="${unit}"><title>${escape(name)}</title></circle>`).join('')}
</svg>`;
  const kinds = (values: { kind: string }[]) => {
    const counts = new Map<string, number>();
    for (const { kind } of values) counts.set(kind, (counts.get(kind) ?? 0) + 1);
    return [...counts].map(([kind, count]) => `${count} ${kind}${count === 1 ? '' : 's'}`).join(', ') || 'none';
  };
  const { density, rules } = request.settlements;
  const facts = [
    ['Seed', request.seed],
    ['Biomes', Object.entries(request.biomes).flatMap(([biome, limits]) => Object.entries(limits).map(([key, value]) => `${biome}.${key} ${value}`)).join(', ')],
    ['Settlement density', density],
    ['Changed rules', Object.keys(rules).length ? JSON.stringify(rules) : 'none'],
    ['Map', `x ${min[0]} to ${max[0]} m, z ${min[1]} to ${max[1]} m`],
    ['Pixels', `${grid.width} × ${grid.height}, ${grid.spacing} m each`],
    ['Settlements', kinds(settlements)],
    ['Ways', kinds(ways)],
    ['River flight', onMap === flight.length ? `${riverRoute.seconds} s, all of it on the map` : `${riverRoute.seconds} s, ${onMap} of ${flight.length} frames on the map`],
    ['Worldgen', worldgen.commit ?? 'unknown revision'],
  ].map(([term, value]) => `<dt>${escape(term)}</dt><dd>${escape(value)}</dd>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(request.seed)} · Worldgen</title><style>
*{box-sizing:border-box}body{margin:0;background:#f4f3ef;color:#202b27;font:15px system-ui,sans-serif}header{display:flex;gap:.6rem;align-items:center;flex-wrap:wrap;padding:.8rem 1rem;background:#fff;border-bottom:1px solid #d5dad5}h1{font-size:1.1rem;margin:0}header p{margin:0;color:#52605a;flex:1;font-variant-numeric:tabular-nums}a{color:#253b32;background:#fff;border:1px solid #aebdb4;border-radius:.35rem;padding:.45rem .7rem;text-decoration:none}a:focus-visible{outline:3px solid #c36b27;outline-offset:2px}
main{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1rem;padding:1rem}figure{margin:0}figcaption{font-weight:600;margin-bottom:.4rem}.map{position:relative;aspect-ratio:${across}/${down};overflow:hidden;border-radius:.25rem;box-shadow:0 1px 4px #0003;cursor:crosshair}.map img,.map svg{position:absolute;inset:0;width:100%;height:100%;display:block}.map i{position:absolute;width:15px;height:15px;margin:-7.5px;border:2px solid #fff;outline:1px solid #000;border-radius:50%;pointer-events:none}
.key{display:flex;flex-wrap:wrap;gap:.3rem .9rem;margin:.5rem 0 0;color:#52605a;font-size:.85rem;align-items:center}.ramp{flex:1;height:.7rem;background:linear-gradient(90deg,#000,#fff);border:1px solid #aebdb4}.key b{display:inline-block;width:1.2rem;height:.25rem;margin-right:.35rem;vertical-align:middle}
#routes img{filter:grayscale(1) brightness(1.15) contrast(.6)}polyline{fill:none;vector-effect:non-scaling-stroke;stroke-linejoin:round}.way{stroke:#8a2f0b;stroke-width:1.5}.road{stroke:#d9480f;stroke-width:3}.flight{stroke:#0b5cad;stroke-width:2.5;stroke-dasharray:6 4}.still{fill:#0b5cad;stroke:#fff;vector-effect:non-scaling-stroke}.place{fill:#e6a70033;stroke:#8a6200;stroke-width:1.5;vector-effect:non-scaling-stroke}
dl{margin:0 1rem 1rem;padding:1rem;background:#fff;border:1px solid #d5dad5;border-radius:.35rem;display:grid;grid-template-columns:auto minmax(0,1fr) auto minmax(0,1fr);gap:.35rem .9rem}dt{font-weight:600}dd{margin:0;overflow-wrap:anywhere}
@media(max-width:900px){main{grid-template-columns:1fr}dl{grid-template-columns:auto minmax(0,1fr)}}[data-embedded] header,[data-embedded] dl{display:none}[data-embedded] main{padding:.5rem;gap:.5rem;grid-template-columns:repeat(3,minmax(0,1fr))}
</style></head><body><header><h1>${escape(request.seed)}</h1><p id="position" aria-live="off">Point at a map to find the same place on the others.</p>
${outputs.map(({ label, path }) => `<a href="${linkTo(path)}" download="${path}">${label}</a>`).join('')}</header>
<main><figure id="minimap"><figcaption>Minimap</figcaption>${map('minimap')}</figure>
<figure id="heightfield"><figcaption>Heightfield</figcaption>${map('heightfield')}<div class="key"><span>${metres(heightfield.minMetres)}</span><span class="ramp"></span><span>${metres(heightfield.maxMetres)}</span></div></figure>
<figure id="routes"><figcaption>Routes</figcaption>${map('routes', overlay)}<div class="key"><span><b style="background:#d9480f"></b>Road</span><span><b style="background:#8a2f0b"></b>Street or lane</span><span><b style="background:#e6a700"></b>Settlement</span><span><b style="background:#0b5cad"></b>River flight and stills</span></div></figure></main>
<dl>${facts}</dl>
<script>if(window.parent!==window)document.documentElement.dataset.embedded='comparison';
const maps=[...document.querySelectorAll('[data-map]')],text=document.getElementById('position'),min=${JSON.stringify(min)},size=${JSON.stringify([across, down])};
for(const map of maps)map.addEventListener('pointerleave',()=>{for(const mark of document.querySelectorAll('.map i'))mark.hidden=true});
for(const map of maps)map.addEventListener('pointermove',event=>{const box=map.getBoundingClientRect(),at=[(event.clientX-box.left)/box.width,(event.clientY-box.top)/box.height];
for(const other of maps){const mark=other.querySelector('i');mark.hidden=other===map;mark.style.left=at[0]*100+'%';mark.style.top=at[1]*100+'%'}
text.textContent='x '+Math.round(min[0]+at[0]*size[0])+' m, z '+Math.round(min[1]+at[1]*size[1])+' m'});</script></body></html>`;
}
