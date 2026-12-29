// Check the finished library as a consumer would, including each GLB's embedded surface data.
import { checkEntrance, checkRoute } from './walk.ts';
import { glbTriangles } from '../../../test/geometry-glb.ts';
import { join, resolve } from 'node:path';
import { strict as assert } from 'node:assert';
import { readdir } from 'node:fs/promises';

type Box = { id?: string; min: [number, number, number]; max: [number, number, number] };
type File = { role: string; path: string; triangles: number; boxes?: Box[] };
type Texture = { index: number };
/** The parts of a GLB's JSON that this check reads. */
type Gltf = {
  meshes: { primitives: { indices: number; material: number; attributes: Record<string, number> }[] }[];
  accessors: { count: number }[]; textures: { source: number }[]; images: { bufferView?: number }[];
  materials: { normalTexture: Texture; pbrMetallicRoughness: { baseColorTexture: Texture } }[];
};
/** An entry that the file must have. */
function at<Value>(list: readonly Value[], index: number, what: string): Value {
  const value = list[index];
  assert(value !== undefined, 'Missing ' + what);
  return value;
}

if (!process.argv[2]) throw new Error('Expected the finished library');
const root = resolve(process.argv[2]);
const sections = {
  Architecture: 'beacon townhouse emporium clocktower works',
  Interior: 'beacon-inside townhouse-inside emporium-inside',
  Facade: 'awning sash dark-sash door mansard porthole shop turret wall windows chimney vent',
  Hardware: 'bolt nut washer rivet cog-10 cog-16 cog-24 cog-32 hammer',
  Plumbing: 'elbow tee flange pipe-0-5 pipe-1 pipe-2 pipe-4 pipe-rack valve',
  Machinery: 'boiler clock compressor dial dynamo flywheel gears receiver stack',
  Street: 'bench bollard bridge crate lantern railing streetlight',
};
const inventory: { id: string; name: string; category: string; triangles: number; nodes: number; roles: string[] }[] = [];
for (const [category, names] of Object.entries(sections)) for (const id of names.split(' ')) {
  const base = join(root, 'models', id);
  const graph = await Bun.file(join(root, 'graphs', id + '.workflow.json')).json();
  assert.equal(graph.documentId, id);
  const { files }: { files: File[] } = await Bun.file(join(base, 'parts.json')).json();
  const collision = () => files.find(item => item.role === 'collision')?.boxes ?? [];
  const display = at(files, 0, 'display of ' + id), { triangles } = display;
  assert.equal(display.role, 'display');
  assert(triangles > 0 && triangles <= (category === 'Interior' ? 9000 : category === 'Architecture' ? 7000 : 2000), id);
  for (const file of files) {
    const bytes = await Bun.file(join(base, file.path)).bytes();
    const header = new DataView(bytes.buffer, bytes.byteOffset);
    assert.equal(header.getUint32(0, true), 0x46546c67);
    const doc: Gltf = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + header.getUint32(12, true))));
    const primitives = doc.meshes.flatMap(mesh => mesh.primitives);
    assert.equal(primitives.reduce((n, p) => n + at(doc.accessors, p.indices, 'indices').count, 0), 3 * file.triangles);
    if (file.role === 'display') {
      for (const p of primitives) {
        const mat = at(doc.materials, p.material, 'material');
        assert(p.attributes.TANGENT != null && p.attributes.TEXCOORD_0 != null);
        for (const map of [mat.normalTexture, mat.pbrMetallicRoughness.baseColorTexture]) {
          assert(at(doc.images, at(doc.textures, map.index, 'texture').source, 'image').bufferView != null);
        }
      }
    } else assert.equal(file.triangles, 12 * (file.boxes?.length ?? 1));
  }
  if (category === 'Interior') {
    const boxes = collision();
    const door = id === 'emporium-inside' ? -1.055 : -.65;
    const floors = id === 'townhouse-inside' ? 2 : 3;
    checkRoute(boxes, door, floors);
    checkEntrance(glbTriangles(await Bun.file(join(base, 'display.glb')).bytes()), door);
    const exterior = join(root, 'models', id.replace('-inside', ''), 'display.glb');
    const closed = glbTriangles(await Bun.file(exterior).bytes());
    assert.throws(() => checkEntrance(closed, door), /blocks the doorway/);
    const blocked: Box[] = [...boxes, { id: 'closed door', min: [-2,0,1.9], max: [2,2.4,2.1] }];
    assert.throws(() => checkRoute(blocked, door, floors), /Blocked by closed door/);
  }
  if (id === 'pipe-rack') {
    const boxes = collision();
    assert(boxes.length === 3 && boxes.every(b => b.max[0] < -1 || b.min[0] > 1 || b.min[1] > 3));
  }
  inventory.push({ id, name: graph.documentName, category, triangles, nodes: graph.document.nodes.length, roles: files.map(f => f.role) });
}
assert.deepEqual(inventory.map(p => p.id).sort(), (await readdir(join(root, 'models'))).sort());
await Bun.write(join(root, 'inventory.json'), JSON.stringify(inventory, null, 2) + '\n');
console.log(inventory.length, 'assemblies checked');
