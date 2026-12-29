import { expect, test } from 'bun:test';
import type { RunManifest } from './project.ts';
import { buildGeometryViewer, viewerData } from './viewer.ts';

const fixtures = new URL('./fixtures/', import.meta.url);
const files: Record<string, Uint8Array> = {
  'outputs/01-arch.geometry.glb': await Bun.file(new URL('arch-curve.glb', fixtures)).bytes(),
  'outputs/01-arch.geometry.geometry.json': await Bun.file(new URL('arch-curve.geometry.json', fixtures)).bytes(),
  'outputs/02-scatter.points.glb': Uint8Array.from([1, 2, 3]),
  'outputs/02-scatter.points.geometry.json': new TextEncoder().encode(JSON.stringify({ schema: 'geometry-nodes-sidecar-v1', pointCloud: { count: 1, positions: [0.5, 1, -2], attributes: [] } })),
};
const ref = (path: string) => ({ path, sha256: 'a'.repeat(64), byteLength: files[path]?.length ?? 1 });
const manifest = {
  library: { id: 'asset-tooling.geometry-nodes', version: 1, sha256: 'f'.repeat(64) }, blenderVersion: '5.3.0', producer: { revision: 'd8b35d73', dirty: false },
  notices: ['Scatter <b> (scatter): saved against an older library'],
  nodes: [
    { id: 'arch', label: 'Arch curve', starter: { label: 'Arch curve (Catmull-Rom, 7 control points)' },
      outputs: [{ socket: 'Geometry', glb: ref('outputs/01-arch.geometry.glb'), sidecar: ref('outputs/01-arch.geometry.geometry.json'), description: '1 curve (7 control points)' }] },
    { id: 'scatter', label: 'Scatter</script>', group: 'Scatter on Surface', cache: 'hit', cacheKey: 'b'.repeat(64),
      receipt: ref('outputs/02-scatter.geometry-nodes.receipt.json'), generationReceipt: ref('outputs/02-scatter.generation.receipt.json'),
      outputs: [{ socket: 'Points', glb: ref('outputs/02-scatter.points.glb'), sidecar: ref('outputs/02-scatter.points.geometry.json'), description: 'point cloud: 1 point' }] },
  ],
} as unknown as RunManifest;
const read = async (path: string) => files[path]!;

test('embeds every node output with its GLB, its sidecar (curves and points intact) and its downloads', async () => {
  const data = await viewerData({ manifest, read });
  const fixture = await Bun.file(new URL('arch-curve.geometry.json', fixtures)).json();
  expect(data.nodes[0]!.outputs[0]!.sidecar).toEqual(fixture);
  expect(Buffer.from(data.nodes[0]!.outputs[0]!.glb, 'base64')).toEqual(Buffer.from(files['outputs/01-arch.geometry.glb']!));
  expect(data.nodes[1]!.outputs[0]!.sidecar!.pointCloud!.positions).toEqual([0.5, 1, -2]);
  expect(data.nodes[1]).toMatchObject({ cache: 'hit', receipt: 'outputs/02-scatter.geometry-nodes.receipt.json', generationReceipt: 'outputs/02-scatter.generation.receipt.json' });
  expect(data.nodes[1]!.outputs[0]!.glbPath).toBe('outputs/02-scatter.points.glb');
  // A material output is marked, since its GLB has no mesh to draw.
  const paint = { id: 'stone', label: 'Stone', group: 'Stone Material', outputs: [{ ...manifest.nodes[1]!.outputs[0], socket: 'Material', material: true }] } as RunManifest['nodes'][number];
  const marked = await viewerData({ manifest: { ...manifest, nodes: [...manifest.nodes, paint] }, read });
  expect(marked.nodes.map(node => node.outputs[0]!.material)).toEqual([false, false, true]);

  const html = await buildGeometryViewer({ manifest, read });
  expect(html).toContain('asset-tooling.geometry-nodes v1 · ffffffffffff · Blender 5.3.0');
  expect(html).not.toMatch(/<script[^>]+src=/);
  expect(html).not.toContain('Scatter</script>');
  expect(html).not.toContain('Scatter <b>');
  const embedded = JSON.parse(/<script id="geometry-data" type="application\/json">(.*?)<\/script>/s.exec(html)![1]!);
  expect(embedded).toEqual(data);
  expect(html).toContain('curves as lines · points as dots');
});
