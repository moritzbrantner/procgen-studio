// Explicit real-producer acceptance. See projects/geometry/README.md for prerequisites.
import { expect, test } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openProject } from '../projects/geometry/project.mjs';
import { distanceToMesh, glbInstances, glbTriangles, parseGlb } from './geometry-glb.mjs';

const root = resolve(import.meta.dir, '..');
const read = async path => JSON.parse(await readFile(path, 'utf8'));

function measure(bytes) {
  const triangles = glbTriangles(bytes);
  const materials = Object.fromEntries(parseGlb(bytes).json.materials.map(m => [m.name, m.pbrMetallicRoughness.baseColorFactor]));
  const positions = new Bun.CryptoHasher('sha256');
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (const triangle of triangles) {
    positions.update(new Float32Array(triangle.flat()));
    for (const point of triangle) {
      for (let axis = 0; axis < 3; axis++) {
        low[axis] = Math.min(low[axis], point[axis]);
        high[axis] = Math.max(high[axis], point[axis]);
      }
    }
  }
  expect(triangles.length).toBeGreaterThan(0);
  expect(low[1]).toBeCloseTo(0, 4);
  return { materials, positions: positions.digest('hex'), width: high[0] - low[0], height: high[1] - low[1], depth: high[2] - low[2], triangles: triangles.length };
}

test('Studio world meshes replay from fresh caches and follow edits in metres', async () => {
  const out = await mkdtemp(join(tmpdir(), 'world-geometry-'));
  try {
    async function bake(name, edits = {}) {
      const file = await read(join(root, 'projects/geometry', name + '.workflow.json'));
      for (const [id, settings] of Object.entries(edits)) {
        Object.assign(file.document.nodes.find(node => node.id === id).data, settings);
      }
      const project = await openProject({ out, 'producer-cache': join(out, crypto.randomUUID()) }, root);
      const dir = await project.bake(project.compile(JSON.stringify(file)), crypto.randomUUID());
      const { assets } = await read(join(dir, 'manifest.json'));
      const measured = {};
      for (const asset of assets) {
        expect(asset.variant).toBe('mesh');
        measured[asset.key] = measure(await readFile(join(dir, asset.path)));
      }
      return measured;
    }
    const garden = await bake('garden');
    expect(Object.keys(garden).sort()).toEqual(['bench', 'chair', 'flower', 'plant', 'sofa', 'table'].map(item => 'infinigen-' + item));
    expect(await bake('garden')).toEqual(garden);
    const edited = await bake('garden', {
      'infinigen-table': { depth: 1.2 }, 'infinigen-chair': { seed: 19 },
      'infinigen-plant': { leaves: 6 }, 'infinigen-flower': { scale: 2 },
      'infinigen-sofa': { scale: 1.5 }, 'infinigen-bench': { scale: 0.8 },
    });
    expect(garden['infinigen-table'].depth).toBeCloseTo(0.9, 3);
    expect(edited['infinigen-table'].depth).toBeCloseTo(1.2, 3);
    expect(edited['infinigen-chair'].positions).not.toEqual(garden['infinigen-chair'].positions);
    expect(edited['infinigen-plant'].triangles).toBeLessThan(garden['infinigen-plant'].triangles);
    for (const [name, scale] of [['flower', 2], ['sofa', 1.5], ['bench', 0.8]]) {
      const key = 'infinigen-' + name;
      expect(edited[key].height).toBeCloseTo(garden[key].height * scale, 4);
      expect(edited[key].triangles).toBe(garden[key].triangles);
    }

    const street = await bake('street');
    expect(await bake('street')).toEqual(street);
    const curved = street['street-sweep'];
    expect(curved.height).toBeCloseTo(0.27, 4);
    expect(curved.depth).toBeGreaterThan(11);
    expect(Object.keys(curved.materials).sort()).toEqual(['Asphalt', 'Sidewalk']);
    const straight = await bake('street', {
      'street-path': { bend: 0, length: 40 },
      'street-sweep': { road_width: 8, sidewalk: 2, curb_height: 0.2 },
    });
    function checkStreet(model) {
      if (Math.abs(model.depth - 12) > 0.001 || Math.abs(model.width - 40) > 0.001 ||
          Math.abs(model.height - 0.32) > 0.001) throw new Error('Street dimensions differ');
    }
    expect(() => checkStreet(curved)).toThrow('Street dimensions differ');
    checkStreet(straight['street-sweep']);

    const badlands = await bake('badlands');
    expect(await bake('badlands')).toEqual(badlands);
    expect(new Set(Object.values(badlands).map(mesh => mesh.positions)).size).toBe(3);
    // The mesa is our own Mesa group, with Detail set to the 64 points a side that the A.N.T. presets beside it take.
    for (const mesh of Object.values(badlands)) {
      expect([mesh.width, mesh.depth, mesh.height]).toEqual([30, 30, 8].map(value => expect.closeTo(value, 3)));
      expect(mesh.triangles).toBe(2 * 63 * 63);
    }
    const mesa = (await bake('badlands', { mesa: { height: 5, depth: 18 } })).mesa;
    expect([mesa.height, mesa.depth, mesa.width]).toEqual([5, 18, 30].map(value => expect.closeTo(value, 3)));
    expect(Object.keys(badlands.mesa.materials)).toEqual(['Mesa']);
    const original = await bake('hamlet');
    expect(await bake('hamlet')).toEqual(original);
    const roof = original['french-house'].materials['House Roof'];
    expect(roof[0]).toBeGreaterThan(roof[1]);
    expect(original.mtree.materials.Leaves[1]).toBeGreaterThan(original.mtree.materials.Leaves[0]);
    const changed = await bake('hamlet', { 'french-house': { floors: 3 }, mtree: { height: 5 }, boulder: { width: 4 } });
    expect(changed['french-house'].height).toBeGreaterThan(original['french-house'].height + 1);
    expect(changed.mtree.height).toBeLessThan(original.mtree.height - 1);
    const checkWidth = model => {
      if (Math.abs(model.width - 4) > 0.001) throw new Error('Boulder width edit was ignored');
    };
    expect(() => checkWidth(original.boulder)).toThrow('width edit was ignored');
    checkWidth(changed.boulder);
    const terrain = await bake('landforms');
    // All three are our own groups. Terrain has a point every 0.25 m. The river and the cliff have Detail set to the 64
    // points a side that the A.N.T. presets they replaced took.
    for (const [key, cells] of [['river', 63], ['terrain', 120], ['cliff', 63]]) {
      expect(terrain[key].width).toBeCloseTo(30);
      expect(terrain[key].depth).toBeCloseTo(30);
      expect(terrain[key].height).toBeCloseTo(8);
      expect(terrain[key].triangles).toBe(2 * cells * cells);
    }
    // Each follows its own edit and not its neighbour's: the river gets another height and depth than the other two.
    const edits = { terrain: [5, 18], cliff: [5, 18], river: [6, 21] };
    const lower = await bake('landforms', Object.fromEntries(Object.entries(edits).map(([key, [height, depth]]) => [key, { height, depth }])));
    for (const [key, [height, depth]] of Object.entries(edits)) {
      expect([lower[key].height, lower[key].depth, lower[key].width]).toEqual([height, depth, 30].map(value => expect.closeTo(value, 3)));
    }
    // One stone colour each, as the tools' meshes had, and the river's bed in a second one.
    expect(Object.keys(terrain.terrain.materials)).toEqual(['Terrain']);
    expect(Object.keys(terrain.cliff.materials)).toEqual(['Cliff']);
    expect(Object.keys(terrain.river.materials)).toEqual(['River Bank', 'River Bed']);
    expect(Object.keys(original.boulder.materials)).toEqual(['Boulder']);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
}, 3_600_000);

test('Infinigen plants scatter on the generated terrain and follow the scatter seed', async () => {
  const out = await mkdtemp(join(tmpdir(), 'groundcover-'));
  try {
    const file = await read(join(root, 'projects/geometry/groundcover.workflow.json'));
    async function scatter() {
      const project = await openProject({ out, 'producer-cache': join(out, crypto.randomUUID()) }, root);
      const dir = await project.bake(project.compile(JSON.stringify(file)), crypto.randomUUID());
      const { nodes } = await read(join(dir, 'geometry.json'));
      function bytes(id, socket) {
        const node = nodes.find(item => item.id === id);
        return readFile(join(dir, node.outputs.find(output => output.socket === socket).glb.path));
      }
      const ground = glbTriangles(await bytes('terrain', 'Mesh'));
      const instances = await bytes('scatter', 'Instances');
      const positions = glbInstances(instances).map(instance => instance.translation);
      expect(positions.length).toBeGreaterThan(20);
      expect(parseGlb(instances).json.materials.map(m => m.name)).toContain('Infinigen Plant 0');
      const onGround = point => distanceToMesh(point, ground) < 1e-4;
      expect(positions.every(onGround)).toBe(true);
      const [x, y, z] = positions[0];
      expect(onGround([x, y + 1, z])).toBe(false);
      return positions;
    }
    const original = await scatter();
    expect(await scatter()).toEqual(original);
    file.document.nodes.find(node => node.id === 'scatter').data.seed = 73;
    expect(await scatter()).not.toEqual(original);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
}, 300000);
