import { bundleViewer } from '../../src/author.ts';
import type { HousePlan, HouseRequest } from './plan.ts';

const escape = (value: unknown) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
let bundle: Promise<string> | undefined;
const browserCode = () => bundle ??= bundleViewer(new URL('./viewer-browser.ts', import.meta.url).pathname, 'house viewer');

type HouseView = { glb: Uint8Array; planHtml: string; request: HouseRequest; plan?: Pick<HousePlan, 'porch' | 'items'> };
/** The parts of the plan the page needs: which side the porch is on, and which items are the roof. */
export type ViewerPlan = Pick<HousePlan, 'porch'> & { items?: { key?: string }[] };
export async function buildHouseViewer({ glb, planHtml, request, plan }: HouseView): Promise<string> {
  const [code, threeLicense, studioLicense] = await Promise.all([
    browserCode(),
    Bun.file(new URL('../LICENSE', import.meta.resolve('three'))).text(),
    Bun.file(new URL('../../LICENSE', import.meta.url)).text(),
  ]);
  const licenses = JSON.stringify({ 'Three.js': threeLicense, 'Procgen Studio': studioLicense }).replaceAll('<', '\\u003c');
  const viewerPlan = JSON.stringify({ porch: plan?.porch, items: plan?.items ?? [] }).replaceAll('<', '\\u003c');
  const details = [request.variant, `${request.set.entryProfile} entry`, `${request.set.flooring} floor`].map(escape).join(' · ');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Outpost house</title><style>
*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:flex;flex-direction:column;background:#f4f3ef;color:#202b27;font:15px system-ui,sans-serif}header{display:flex;align-items:center;gap:1rem;flex-wrap:wrap;padding:.8rem 1rem;background:#fff;border-bottom:1px solid #d5dad5}h1{font-size:1.1rem;margin:0}header p{margin:0;color:#52605a;flex:1}nav{display:flex;gap:.4rem;flex-wrap:wrap}button,a{font:inherit;color:#253b32;background:#fff;border:1px solid #aebdb4;border-radius:.35rem;padding:.5rem .75rem;cursor:pointer;text-decoration:none}button[aria-pressed=true]{background:#244a3a;color:white;border-color:#244a3a}button:focus-visible,a:focus-visible,canvas:focus-visible{outline:3px solid #c36b27;outline-offset:2px}main{flex:1;min-height:320px;position:relative}#viewport,iframe{position:absolute;inset:0;width:100%;height:100%;border:0}#viewport canvas{display:block;width:100%;height:100%;touch-action:none}#status{position:absolute;top:1rem;left:1rem;max-width:30rem;margin:0}#status:empty{display:none}.hint{position:absolute;bottom:.6rem;left:.8rem;padding:.3rem .5rem;background:#ffffffe0;border-radius:.3rem;font-size:.8rem;pointer-events:none}#viewport[hidden],iframe[hidden]{display:none}@media(max-width:650px){header{gap:.5rem}header p{flex-basis:100%}}[data-embedded] header,[data-embedded] .hint{display:none}[data-embedded] main{min-height:0}
</style></head><body><header><h1>Outpost house</h1><p>${details}</p><nav aria-label="House view"><button id="model-tab" aria-pressed="true">3D model</button><button id="plan-tab" aria-pressed="false">Floor plan</button><button id="roof" hidden aria-pressed="false">Hide roof</button><button id="reset">Reset view</button><a id="download" download="outpost-house.glb">Download GLB</a></nav></header><main><div id="viewport"><p id="status" role="status">Loading model…</p><span class="hint">Drag to orbit · scroll to zoom · arrow keys to rotate</span></div><iframe id="plan" title="House floor plan" hidden srcdoc="${escape(planHtml)}"></iframe></main><script id="software-licenses" type="application/json">${licenses}</script><script id="viewer-plan" type="application/json">${viewerPlan}</script><script id="model-data" type="application/octet-stream">${Buffer.from(glb).toString('base64')}</script><script type="module">${code}</script></body></html>`;
}
