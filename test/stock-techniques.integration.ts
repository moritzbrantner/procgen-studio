// Run explicitly with Studio's pinned producers and Blender.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { graphFromList } from '../projects/geometry/catalog.ts';
import { openProject } from '../projects/geometry/project.ts';
import { buildAssemblies } from '../projects/geometry/stock-build.ts';
import { techniqueExamples } from '../projects/geometry/steampunk/techniques.ts';
import { parseGlb, accessor, type GltfJson } from './geometry-glb.ts';

const output = await mkdtemp(join(tmpdir(), 'techniques-'));
const assets = resolve(process.env.GEOMETRY_ASSET_TOOLING ?? '.producers/asset-tooling');
const { finishStock } = await import(join(assets, 'scripts/finish-stock.ts'));
try {
  const project = await openProject({ out: join(output, 'studio'), 'producer-cache': process.env.GAME_PARTS_CACHE },
    resolve(import.meta.dir, '..'));
  const parts = techniqueExamples();
  const techniques = project.catalog.templates.filter(t => t.category === 'Surface and mesh techniques');
  assert.equal(techniques.length, 12);
  await buildAssemblies({ parts, selected:new Set(), project, output, assets, spec:{overrides:{}}, finishStock });
  const model = (id: string, role: string) => Bun.file(join(output, 'models', id, role + '.glb'));
  async function inspect(id: string, role: string, count: number) {
    const glb = parseGlb(await model(id, role).bytes());
    const [mesh] = glb.json.meshes as [GltfJson['meshes'][number]];
    const [primitive] = mesh.primitives as [GltfJson['meshes'][number]['primitives'][number]];
    assert.equal(accessor(glb, primitive.indices!).length, count * 3);
    assert.ok(!Object.keys(primitive.attributes).some(key => key.startsWith('_stock_')));
    if (role === 'display') {
      const material = glb.json.materials![primitive.material!]!;
      assert.ok(material.normalTexture && material.pbrMetallicRoughness.baseColorTexture);
      return { read: (key: string) => accessor(glb, primitive.attributes[key]!), layers:material.extras?.stockLayers };
    }
  }
  const panel = (await inspect('service-panel', 'display', 10))!;
  assert.deepEqual(panel.layers, {rain:.63, soot:.34, trim:.87, warning:1});
  assert.ok(panel.read('TEXCOORD_0').some(([u,v]) => u === 1 && v === 0));
  const sleeve = (await inspect('copper-sleeve', 'display', 96))!;
  assert.deepEqual(sleeve.layers, {wear:.8, oxidation:.92, scratches:.86});
  assert.ok(sleeve.read('TEXCOORD_0').every(([,v]) => v! > .25 && v! < .8));
  assert.ok(sleeve.read('NORMAL').some(([x,y]) => x === 1 && y === 0));
  for (const id of ['service-panel','copper-sleeve']) await inspect(id, 'collision', 12);
  const reed = (await inspect('reed-blade', 'display', 12))!;
  assert.equal(await model('reed-blade', 'collision').exists(), false);
  assert.deepEqual([...new Set(reed.read('_BEND'))].sort(), [0,1]);
  assert.ok(Math.abs(Math.max(...reed.read('_FLUTTER') as unknown as number[]) - .48) < 1e-5);
  assert.ok((reed.read('_GUST_PHASE') as unknown as number[]).every(v => Math.abs(v - .34) < 1e-5));
  for (const part of parts) {
    const file = graphFromList(part, project.catalog);
    const exported = await project.blend!.write(project.compile(JSON.stringify(file)));
    assert.equal(exported.mode, 'procedural');
    const imported = await project.blend!.read(exported.bytes);
    assert.equal(imported.mode, 'procedural');
    const graph = imported.files[0]!.document;
    for (const node of file.document.nodes) {
      const restored = graph.nodes.find(n => n.id === node.id)!;
      assert.equal(restored.kind, node.kind);
      for (const [key,value] of Object.entries(node.data!)) {
        if (typeof value === 'number') assert.ok(Math.abs((restored.data![key] as number)-value) < 1e-5);
      }
    }
    assert.equal(graph.edges.length, file.document.edges.length);
  }
  console.log('Verified technique maps, trim bounds, shading, wind weights, proxies and editable Blender round trips');
} finally {
  await rm(output, {recursive:true, force:true});
}
