// A self-contained page for one geometry run: every node's output geometry (meshes and instances from the GLB, point
// clouds and curves from the sidecar) in a three.js viewer, with the downloads and the replay facts.
import { bundleViewer } from '../../src/author.ts';
import type { Sidecar } from './contract.ts';
import type { RunManifest } from './project.ts';

const escape = (value: unknown) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const json = (value: unknown) => JSON.stringify(value).replaceAll('<', '\\u003c');
let bundle: Promise<string> | undefined;
const browserCode = () => bundle ??= bundleViewer(new URL('./viewer-browser.ts', import.meta.url).pathname, 'geometry viewer');

type ViewerSource = { manifest: RunManifest; read: (path: string) => Promise<Uint8Array> };
export type ViewerOutput = {
  socket: string; description: string; material: boolean; glb: string; glbPath: string; glbSha256: string; sidecar: Sidecar | null; sidecarPath: string | null;
};
export type ViewerNode = {
  id: string; label: string; group: string | null; starter: string | null; cache: string | null; cacheKey: string | null;
  receipt: string | null; generationReceipt: string | null; outputs: ViewerOutput[];
};
export type ViewerData = {
  library: RunManifest['library']; blenderVersion: string; notices: string[]; producer: { revision: string | null; dirty: boolean | null }; nodes: ViewerNode[];
};

/** The data the page embeds: per node, its outputs with the GLB (base64), the parsed sidecar and download paths. */
export async function viewerData({ manifest, read }: ViewerSource): Promise<ViewerData> {
  return {
    library: manifest.library, blenderVersion: manifest.blenderVersion, notices: manifest.notices ?? [],
    producer: { revision: manifest.producer?.revision ?? null, dirty: manifest.producer?.dirty ?? null },
    nodes: await Promise.all(manifest.nodes.map(async node => ({
      id: node.id, label: node.label ?? node.id, group: node.group ?? null, starter: node.starter?.label ?? null,
      cache: node.cache ?? null, cacheKey: node.cacheKey ?? null,
      receipt: node.receipt?.path ?? null, generationReceipt: node.generationReceipt?.path ?? null,
      outputs: await Promise.all(node.outputs.map(async output => ({
        socket: output.socket, description: output.description, material: output.material === true,
        glb: Buffer.from(await read(output.glb.path)).toString('base64'), glbPath: output.glb.path, glbSha256: output.glb.sha256,
        sidecar: output.sidecar ? JSON.parse(new TextDecoder().decode(await read(output.sidecar.path))) : null,
        sidecarPath: output.sidecar?.path ?? null,
      }))),
    }))),
  };
}

export async function buildGeometryViewer({ manifest, read }: ViewerSource): Promise<string> {
  const [code, threeLicense, studioLicense, data] = await Promise.all([
    browserCode(), Bun.file(new URL('../LICENSE', import.meta.resolve('three'))).text(), Bun.file(new URL('../../LICENSE', import.meta.url)).text(),
    viewerData({ manifest, read }),
  ]);
  const licenses = json({ 'Three.js': threeLicense, 'Procgen Studio': studioLicense });
  const library = `${manifest.library.id} v${manifest.library.version} · ${manifest.library.sha256.slice(0, 12)} · Blender ${manifest.blenderVersion}`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Geometry</title><style>
*{box-sizing:border-box}body{margin:0;height:100dvh;display:flex;flex-direction:column;font:15px system-ui,sans-serif;color:#202b27;background:#f4f3ef}header{display:flex;gap:1rem;align-items:baseline;flex-wrap:wrap;padding:.8rem 1rem;background:#fff;border-bottom:1px solid #d5dad5}h1{font-size:1.15rem;margin:0}header p{margin:0;color:#52605a;font-size:.85rem}main{flex:1;min-height:0;display:grid;grid-template-columns:19rem minmax(0,1fr)}aside{overflow:auto;padding:1rem;background:#fff;border-right:1px solid #d5dad5}aside h2{font-size:.95rem;margin:0 0 .5rem}.list{display:grid;gap:.3rem}.item{text-align:left;display:block;width:100%;padding:.55rem .6rem;border:1px solid #d5dad5;background:#fff;border-radius:.3rem;color:inherit;cursor:pointer;font:inherit}.item[aria-pressed=true]{border-color:#244a3a;background:#e5eee8}.item small{display:block;color:#52605a}.cache{display:inline-block;margin-left:.3rem;padding:0 .3rem;border-radius:.2rem;font-size:.75rem;background:#e9ece9}.cache.hit{background:#d6ead9}.notices{margin:1rem 0 0;padding:.5rem .7rem;background:#fff4dc;border:1px solid #e5c77d;border-radius:.3rem;font-size:.85rem}.notices:empty{display:none}.workspace{display:flex;flex-direction:column;min-width:0;min-height:0}.toolbar{padding:.6rem 1rem;background:#fff;display:flex;gap:.5rem;align-items:center;flex-wrap:wrap}.toolbar h2{font-size:1rem;margin:0 auto 0 0}.toolbar button,.downloads a{font:inherit;color:#253b32;background:#fff;border:1px solid #aebdb4;border-radius:.35rem;padding:.4rem .6rem;cursor:pointer;text-decoration:none}.viewport{position:relative;flex:1;min-height:240px}.viewport canvas{display:block;width:100%;height:100%;touch-action:none}.status{position:absolute;left:.8rem;top:.5rem;margin:0;padding:.35rem .5rem;background:#ffffffe8;border-radius:.3rem}.status:empty{display:none}.legend{position:absolute;left:.8rem;bottom:.6rem;margin:0;padding:.35rem .5rem;background:#ffffffe8;border-radius:.3rem;font-size:.8rem}.details{padding:.6rem 1rem;background:#fff;border-top:1px solid #d5dad5;font-size:.85rem}.details ul{margin:.2rem 0 .4rem;padding-left:1.2rem}.downloads{display:flex;gap:.4rem;flex-wrap:wrap}button:focus-visible,a:focus-visible,canvas:focus-visible{outline:3px solid #c36b27;outline-offset:2px}@media(max-width:760px){main{display:flex;flex-direction:column;height:auto}aside{max-height:32dvh;border-right:0}.viewport{height:50dvh}}[data-embedded] header,[data-embedded] aside,[data-embedded] .details{display:none}[data-embedded] main{display:flex;height:100dvh}[data-embedded] .workspace{flex:1}
</style></head><body><header><h1>Geometry</h1><p>${escape(library)}</p></header><main><aside><h2>Nodes</h2><div id="list" class="list" aria-label="Workflow nodes"></div><div id="notices" class="notices" role="note"></div></aside>
<section class="workspace" aria-label="Geometry inspector"><div class="toolbar"><h2 id="title">Select a node</h2><button id="fit" type="button">Fit geometry</button></div>
<div id="viewport" class="viewport"><p id="status" class="status" role="status">Select a node.</p><p id="legend" class="legend">Grid spacing: 1 metre · meshes shaded · curves as lines · points as dots</p></div>
<div class="details"><div id="summary" aria-label="Output geometry"></div><div id="downloads" class="downloads" aria-label="Downloads"></div></div></section></main>
<script id="geometry-data" type="application/json">${json(data)}</script><script id="software-licenses" type="application/json">${licenses}</script><script type="module">${code}</script></body></html>`;
}
