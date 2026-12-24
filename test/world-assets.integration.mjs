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
  return { materials, positions: positions.digest('hex'), width: high[0] - low[0], height: high[1] - low[1], depth: high[2] - low[2], triangles: triangles.length,
    floor: floorContact(triangles) };
}

// Where a mesh touches the floor: its points within 5 mm of its lowest. `nearest` is how near the origin the nearest of
// them is, in metres. `quarters` counts the four quarters round the origin that hold one.
function floorContact(triangles) {
  const points = triangles.flat();
  const lowest = points.reduce((least, point) => Math.min(least, point[1]), Infinity);
  const floor = points.filter(point => point[1] < lowest + 0.005);
  return {
    nearest: floor.reduce((least, [x, , z]) => Math.min(least, Math.hypot(x, z)), Infinity),
    quarters: new Set(floor.filter(([x, , z]) => x !== 0 && z !== 0).map(([x, , z]) => `${x > 0},${z > 0}`)).size,
  };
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
    // Bakes `name` with another height and depth on each node named, and checks that each took its own and not its
    // neighbour's. Every sheet here is 30 m wide.
    async function checkEdits(name, edits) {
      const edited = await bake(name, Object.fromEntries(Object.entries(edits).map(([key, [height, depth]]) => [key, { height, depth }])));
      for (const [key, [height, depth]] of Object.entries(edits)) {
        expect([edited[key].height, edited[key].depth, edited[key].width]).toEqual([height, depth, 30].map(value => expect.closeTo(value, 3)));
      }
    }
    const garden = await bake('garden');
    // The table, the chair, the sofa and the plant are our own groups. The bench and the flower are Infinigen's
    // generators. All six keep the IDs Worldgen's interior kit reads them by.
    expect(Object.keys(garden).sort()).toEqual(['bench', 'chair', 'flower', 'plant', 'sofa', 'table'].map(item => 'infinigen-' + item));
    expect(Object.keys(garden['infinigen-table'].materials)).toEqual(['Table Top', 'Table Base']);
    // Seed 42 draws a chair with a panel back, which has no slats.
    expect(Object.keys(garden['infinigen-chair'].materials)).toEqual(['Chair Seat', 'Chair Back', 'Chair Legs']);
    expect(Object.keys(garden['infinigen-sofa'].materials)).toEqual(['Sofa Body', 'Sofa Seat', 'Sofa Back']);
    expect(Object.keys(garden['infinigen-plant'].materials)).toEqual(['Plant Leaf', 'Plant Stem']);
    expect(await bake('garden')).toEqual(garden);
    // Base 2 is a pedestal: the control for the four legs below.
    const edited = await bake('garden', {
      'infinigen-table': { depth: 1.2, base: 2 }, 'infinigen-chair': { seed: 19 },
      'infinigen-plant': { leaves: 6 }, 'infinigen-flower': { scale: 2 },
      'infinigen-sofa': { scale: 1.5 }, 'infinigen-bench': { scale: 0.8 },
    });
    expect(garden['infinigen-table'].depth).toBeCloseTo(0.9, 3);
    expect(edited['infinigen-table'].depth).toBeCloseTo(1.2, 3);
    // Base is 1 in the saved graph: four legs, a foot in each quarter and none under the middle. A pedestal stands there.
    const fourLegs = table => {
      if (table.floor.quarters !== 4 || table.floor.nearest < 0.6) throw new Error('The table does not stand on four legs');
    };
    fourLegs(garden['infinigen-table']);
    expect(() => fourLegs(edited['infinigen-table'])).toThrow('four legs');
    // Foot on Ground: the plant's stem stands on the ground over the origin.
    expect(garden['infinigen-plant'].floor.nearest).toBeLessThan(0.02);
    expect(garden['infinigen-plant'].floor.quarters).toBe(4);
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
    expect(Object.keys(badlands).sort()).toEqual(['canyon', 'mesa', 'volcano']);
    // All three are our own groups, with Detail set to the 64 points a side that the A.N.T. presets they replaced took.
    for (const mesh of Object.values(badlands)) {
      expect([mesh.width, mesh.depth, mesh.height]).toEqual([30, 30, 8].map(value => expect.closeTo(value, 3)));
      expect(mesh.triangles).toBe(2 * 63 * 63);
    }
    await checkEdits('badlands', { canyon: [6, 21], mesa: [5, 18], volcano: [4, 24] });
    // The mesa has one stone colour, as the tool's mesh had. The canyon's floor and the volcano's lava have one of their own.
    expect(Object.keys(badlands.canyon.materials)).toEqual(['Canyon Wall', 'Canyon Floor']);
    expect(Object.keys(badlands.mesa.materials)).toEqual(['Mesa']);
    expect(Object.keys(badlands.volcano.materials)).toEqual(['Volcano Rock', 'Volcano Lava']);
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
    await checkEdits('landforms', { terrain: [5, 18], cliff: [5, 18], river: [6, 21] });
    // One stone colour each, as the tools' meshes had, and the river's bed in a second one.
    expect(Object.keys(terrain.terrain.materials)).toEqual(['Terrain']);
    expect(Object.keys(terrain.cliff.materials)).toEqual(['Cliff']);
    expect(Object.keys(terrain.river.materials)).toEqual(['River Bank', 'River Bed']);
    expect(Object.keys(original.boulder.materials)).toEqual(['Boulder']);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
}, 3_600_000);

test('Plants scatter on the generated terrain, stand on it by their stems and follow the scatter seed', async () => {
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
      // The plant is our own Plant group.
      expect(parseGlb(instances).json.materials.map(m => m.name)).toEqual(['Plant Leaf', 'Plant Stem']);
      const onGround = point => distanceToMesh(point, ground) < 1e-4;
      expect(positions.every(onGround)).toBe(true);
      const [x, y, z] = positions[0];
      expect(onGround([x, y + 1, z])).toBe(false);
      // An instance stands where its mesh's origin is, so the stem has to stand on the ground over the origin (Foot on
      // Ground) for the plant to stand on the terrain by its stem. Infinigen's plant had the middle of its bounding box
      // there, and its stem 7.5 cm to the side: the same plant moved that far must miss.
      const plant = glbTriangles(await bytes('plant', 'Mesh'));
      const stemAtOrigin = contact => contact.nearest < 0.02 && contact.quarters === 4;
      expect(stemAtOrigin(floorContact(plant))).toBe(true);
      expect(stemAtOrigin(floorContact(plant.map(triangle => triangle.map(([px, py, pz]) => [px + 0.075, py, pz]))))).toBe(false);
      return positions;
    }
    const original = await scatter();
    expect(await scatter()).toEqual(original);
    file.document.nodes.find(node => node.id === 'scatter').data.seed = 73;
    expect(await scatter()).not.toEqual(original);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
  // Three bakes from fresh caches. On the shared machine at load 50 to 100 one of them takes over 100 s.
}, 900_000);
