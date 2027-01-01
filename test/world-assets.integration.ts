// Explicit real-producer acceptance. See projects/geometry/README.md for prerequisites.
import { expect, test } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openProject } from '../projects/geometry/project.ts';
import { bounds, distanceToMesh, glbInstances, glbTriangles, parseGlb, type Instance, type Triangle, type Vec3 } from './geometry-glb.ts';
import type { SavedFile, SavedStep } from './graph.ts';

const root = resolve(import.meta.dir, '..');
const read = async (path: string) => JSON.parse(await readFile(path, 'utf8'));

type Mesh = ReturnType<typeof measure>;
/** The pieces of the saved graphs that the first test measures, by their key in the kit. */
type Piece = 'infinigen-bench' | 'infinigen-chair' | 'infinigen-flower' | 'infinigen-plant' | 'infinigen-sofa' | 'infinigen-table' | 'street-path' | 'street-sweep'
  | 'canyon' | 'mesa' | 'volcano' | 'french-house' | 'tree' | 'boulder' | 'river' | 'terrain' | 'cliff';

function measure(bytes: Uint8Array) {
  const triangles = glbTriangles(bytes);
  const materials: Record<string, number[]> = Object.fromEntries(parseGlb(bytes).json.materials!.map(m => [m.name!, m.pbrMetallicRoughness.baseColorFactor!]));
  const positions = new Bun.CryptoHasher('sha256');
  const low: Vec3 = [Infinity, Infinity, Infinity], high: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const triangle of triangles) {
    positions.update(new Float32Array(triangle.flat()));
    for (const point of triangle) {
      for (let axis = 0; axis < 3; axis++) {
        low[axis] = Math.min(low[axis]!, point[axis]!);
        high[axis] = Math.max(high[axis]!, point[axis]!);
      }
    }
  }
  expect(triangles.length).toBeGreaterThan(0);
  expect(low[1]).toBeCloseTo(0, 4);
  return { materials, positions: positions.digest('hex'), width: high[0] - low[0], height: high[1] - low[1], depth: high[2] - low[2], triangles: triangles.length,
    floor: floorContact(triangles), pieces: piecesAcross(triangles, low[1] + 0.75 * (high[1] - low[1])) };
}

// The separate pieces a level cut through a mesh at `height` falls into across glTF Z, which is a seat's width. Each
// triangle the level passes through gives a stretch of Z. Stretches less than 2 mm apart are one piece. Three quarters
// up a chair the cut passes through its back: a slatted back falls into its slats, a panel is one piece.
function piecesAcross(triangles: readonly Triangle[], height: number) {
  const stretches: [from: number, to: number][] = [];
  for (const triangle of triangles) {
    const cuts: number[] = [];
    for (let corner = 0; corner < 3; corner += 1) {
      const a = triangle[corner]!, b = triangle[(corner + 1) % 3]!;
      if ((a[1] - height) * (b[1] - height) < 0) cuts.push(a[2] + (b[2] - a[2]) * (height - a[1]) / (b[1] - a[1]));
    }
    if (cuts.length === 2) stretches.push([Math.min(...cuts), Math.max(...cuts)]);
  }
  stretches.sort((a, b) => a[0] - b[0]);
  let pieces = 0, end = -Infinity;
  for (const [from, to] of stretches) {
    if (from > end + 0.002) pieces += 1;
    end = Math.max(end, to);
  }
  return pieces;
}

// Where a mesh touches the floor: its points within 5 mm of its lowest. `nearest` is how near the origin the nearest of
// them is, in metres. `quarters` counts the four quarters round the origin that hold one.
function floorContact(triangles: readonly Triangle[]) {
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
    // `only` bakes the named nodes alone, for a control that needs one piece and not its neighbours.
    async function bake(name: string, edits: Partial<Record<Piece | 'grown', object>> = {}, only: readonly string[] | null = null) {
      const file: SavedFile = await read(join(root, 'projects/geometry', name + '.workflow.json'));
      if (only) {
        file.document.nodes = file.document.nodes.filter(node => only.includes(node.id));
        file.document.edges = file.document.edges.filter(edge => only.includes(edge.sourceNodeId) && only.includes(edge.targetNodeId));
      }
      for (const [id, settings] of Object.entries(edits)) {
        Object.assign(file.document.nodes.find(node => node.id === id)!.data, settings);
      }
      const project = await openProject({ out, 'producer-cache': join(out, crypto.randomUUID()) }, root);
      const dir = await project.bake(project.compile(JSON.stringify(file)), crypto.randomUUID());
      const { assets } = await read(join(dir, 'manifest.json'));
      const measured = {} as Record<Piece, Mesh>;
      for (const asset of assets) {
        expect(asset.variant).toBe('mesh');
        measured[asset.key as Piece] = measure(await readFile(join(dir, asset.path)));
      }
      return measured;
    }
    // Bakes `name` with another height and depth on each node named, and checks that each took its own and not its
    // neighbour's. Every sheet here is 30 m wide.
    async function checkEdits(name: string, edits: Partial<Record<Piece, [height: number, depth: number]>>) {
      const edited = await bake(name, Object.fromEntries(Object.entries(edits).map(([key, [height, depth]]) => [key, { height, depth }])));
      for (const [key, [height, depth]] of Object.entries(edits)) {
        expect([edited[key as Piece].height, edited[key as Piece].depth, edited[key as Piece].width]).toEqual([height, depth, 30].map(value => expect.closeTo(value, 3)));
      }
    }
    const garden = await bake('garden');
    // All six are our own groups, and all six keep the IDs Worldgen's interior kit reads them by.
    expect(Object.keys(garden).sort()).toEqual(['bench', 'chair', 'flower', 'plant', 'sofa', 'table'].map(item => 'infinigen-' + item));
    expect(Object.keys(garden['infinigen-table'].materials)).toEqual(['Table Top', 'Table Base']);
    // Back is 1 in the saved graph: slats under a rail, as Infinigen's chair had. The rail is Chair Back.
    expect(Object.keys(garden['infinigen-chair'].materials)).toEqual(['Chair Seat', 'Chair Slats', 'Chair Back', 'Chair Legs']);
    // The same on the bench, whose Infinigen bench had slats under a rail too.
    expect(Object.keys(garden['infinigen-bench'].materials)).toEqual(['Bench Seat', 'Bench Slats', 'Bench Back', 'Bench Legs']);
    expect(Object.keys(garden['infinigen-sofa'].materials)).toEqual(['Sofa Body', 'Sofa Seat', 'Sofa Back']);
    expect(Object.keys(garden['infinigen-plant'].materials)).toEqual(['Plant Leaf', 'Plant Stem']);
    expect(Object.keys(garden['infinigen-flower'].materials)).toEqual(['Flower Petal', 'Flower Centre']);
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
    const fourLegs = (table: Mesh) => {
      if (table.floor.quarters !== 4 || table.floor.nearest < 0.6) throw new Error('The table does not stand on four legs');
    };
    fourLegs(garden['infinigen-table']);
    expect(() => fourLegs(edited['infinigen-table'])).toThrow('four legs');
    // Foot on Ground: the plant's stem stands on the ground over the origin.
    expect(garden['infinigen-plant'].floor.nearest).toBeLessThan(0.02);
    expect(garden['infinigen-plant'].floor.quarters).toBe(4);
    expect(edited['infinigen-chair'].positions).not.toEqual(garden['infinigen-chair'].positions);
    // Slats at any seed and size: three quarters up a chair or a bench a level cut falls into several slats with air
    // between them. The control is the same seat with Back 2, a panel, which is one piece there. Left to the seed
    // (Back 0), seed 42 draws that panel for both.
    const slats = (seat: Mesh) => {
      if (seat.pieces < 2) throw new Error('The back of the seat has no slats');
    };
    slats(garden['infinigen-chair']);
    slats(edited['infinigen-chair']);
    slats(garden['infinigen-bench']);
    slats(edited['infinigen-bench']);
    // One bake holds the three controls: the chair and the bench with a panel, and the flower at seed 42.
    const controls = await bake('garden', { 'infinigen-chair': { back: 2 }, 'infinigen-bench': { back: 2 }, 'infinigen-flower': { seed: 42 } },
      ['infinigen-chair', 'infinigen-bench', 'infinigen-flower']);
    expect(Object.keys(controls['infinigen-chair'].materials)).toEqual(['Chair Seat', 'Chair Back', 'Chair Legs']);
    expect(Object.keys(controls['infinigen-bench'].materials)).toEqual(['Bench Seat', 'Bench Back', 'Bench Legs']);
    expect(() => slats(controls['infinigen-chair'])).toThrow('no slats');
    expect(() => slats(controls['infinigen-bench'])).toThrow('no slats');
    // The flower has Seed 15, which draws a cup about half as high as it is wide, as Infinigen's flower was (0.094 m
    // high and 0.19 m wide). Worldgen fits each piece to an envelope of its own and would stretch a flat flower many
    // times in height. The control is seed 42, the seed of the other pieces, which draws a flat flower 0.02 m high.
    const cupped = (flower: Mesh) => {
      if (flower.height < 0.35 * Math.max(flower.width, flower.depth)) throw new Error('The flower lies flat');
    };
    cupped(garden['infinigen-flower']);
    cupped(edited['infinigen-flower']);
    expect(() => cupped(controls['infinigen-flower'])).toThrow('lies flat');
    expect(edited['infinigen-plant'].triangles).toBeLessThan(garden['infinigen-plant'].triangles);
    for (const [name, scale] of [['flower', 2], ['sofa', 1.5], ['bench', 0.8]] as const) {
      const key = 'infinigen-' + name as Piece;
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
    function checkStreet(model: Mesh) {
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
    const roof = original['french-house'].materials['House Roof']!;
    expect(roof[0]!).toBeGreaterThan(roof[1]!);
    // The tree is one piece. Its bare wood and its plain and dressed leaves live on in it: Worldgen lays every piece out by
    // itself, and would heap the leaves beside the trunk.
    expect(Object.keys(original).sort()).toEqual(['boulder', 'french-house', 'tree']);
    expect(Object.keys(original.tree.materials)).toEqual(['Bark', 'Oak Sprig']);
    const changed = await bake('hamlet', { 'french-house': { floors: 3 }, grown: { height: 5 }, boulder: { width: 4 } });
    expect(changed['french-house'].height).toBeGreaterThan(original['french-house'].height + 1);
    expect(changed.tree.height).toBeLessThan(original.tree.height - 1);
    const checkWidth = (model: Mesh) => {
      if (Math.abs(model.width - 4) > 0.001) throw new Error('Boulder width edit was ignored');
    };
    expect(() => checkWidth(original.boulder)).toThrow('width edit was ignored');
    checkWidth(changed.boulder);
    const terrain = await bake('landforms');
    // All three are our own groups. Terrain has a point every 0.25 m. The river and the cliff have Detail set to the 64
    // points a side that the A.N.T. presets they replaced took.
    for (const [key, cells] of [['river', 63], ['terrain', 120], ['cliff', 63]] as const) {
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

// Bakes a graph that scatters its `plant` over its `terrain` from a fresh cache, and reads what `scatter` placed.
// `turned` reads instances that follow the surface's normal.
async function bakeScatter(file: SavedFile, out: string, { turned = false } = {}) {
  const project = await openProject({ out, 'producer-cache': join(out, crypto.randomUUID()) }, root);
  const dir = await project.bake(project.compile(JSON.stringify(file)), crypto.randomUUID());
  const { nodes }: { nodes: SavedStep[] } = await read(join(dir, 'geometry.json'));
  function bytes(id: string, socket: string) {
    const node = nodes.find(item => item.id === id)!;
    return readFile(join(dir, node.outputs.find(output => output.socket === socket)!.glb.path));
  }
  const placed = await bytes('scatter', 'Instances');
  const ground = glbTriangles(await bytes('terrain', 'Mesh')), plant = glbTriangles(await bytes('plant', 'Mesh'));
  const instances = glbInstances(placed, { turned });
  // The plant is our own Plant group.
  expect(parseGlb(placed).json.materials!.map(m => m.name)).toEqual(['Plant Leaf', 'Plant Stem']);
  // Every plant stands on the terrain: an instance stands where its mesh's origin is.
  const onGround = (point: Vec3) => distanceToMesh(point, ground) < 1e-4;
  expect(instances.every(instance => onGround(instance.translation))).toBe(true);
  const [x, y, z] = instances[0]!.translation;
  expect(onGround([x, y + 1, z])).toBe(false);
  /** Where another node's instances stand. */
  const stand = async (id: string) => glbInstances(await bytes(id, 'Instances'), { turned });
  const look = async (id: string) => parseGlb(await bytes(id, 'Instances')).json.materials as { name: string; alphaMode?: string }[];
  return { ground, plant, instances, stand, look };
}

// The share of the ground's plan that the plants cover, seen from straight above. Every triangle of every plant is
// drawn into a grid of 1 cm cells over the ground's plan (glTF X and Z), and a cell is covered when its middle lies
// under one. `size` makes every plant that many times as large about its own origin.
type Quaternion = [x: number, y: number, z: number, w: number];
type Plan = [x: number, z: number];
function groundCover({ ground, plant, instances }: Awaited<ReturnType<typeof bakeScatter>>, size = 1) {
  const { min, max } = bounds(ground.flat());
  const cell = 0.01, columns = Math.round((max[0] - min[0]) / cell), rows = Math.round((max[2] - min[2]) / cell);
  const covered = new Uint8Array(columns * rows);
  // v + 2 q × (q × v + w v) turns v by the quaternion (q, w).
  const turn = ([qx, qy, qz, w]: Quaternion, [a, b, c]: Vec3): Vec3 => {
    const cx = qy * c - qz * b + w * a, cy = qz * a - qx * c + w * b, cz = qx * b - qy * a + w * c;
    return [a + 2 * (qy * cz - qz * cy), b + 2 * (qz * cx - qx * cz), c + 2 * (qx * cy - qy * cx)];
  };
  for (const { translation, scale, rotation = [0, 0, 0, 1] } of instances) {
    for (const triangle of plant) {
      const [[ax, az], [bx, bz], [cx, cz]] = triangle.map((point): Plan => {
        const [px, , pz] = turn(rotation as Quaternion, point.map((value, axis) => value * scale[axis]! * size) as Vec3);
        return [px + translation[0], pz + translation[2]];
      }) as [Plan, Plan, Plan];
      const area = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(area) < 1e-14) continue;
      const from = (value: number) => Math.max(0, Math.floor(value / cell)), to = (value: number, count: number) => Math.min(count - 1, Math.floor(value / cell));
      for (let i = from(Math.min(ax, bx, cx) - min[0]); i <= to(Math.max(ax, bx, cx) - min[0], columns); i += 1) {
        const px = min[0] + (i + 0.5) * cell;
        for (let j = from(Math.min(az, bz, cz) - min[2]); j <= to(Math.max(az, bz, cz) - min[2], rows); j += 1) {
          const pz = min[2] + (j + 0.5) * cell;
          const u = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / area, v = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / area;
          if (u >= 0 && v >= 0 && u + v <= 1) covered[j * columns + i] = 1;
        }
      }
    }
  }
  return covered.reduce((sum, value) => sum + value, 0) / covered.length;
}
// Our Plant draws a smaller plant than Infinigen's did at the same seed and scale, so the graphs scale it up until
// the ground is covered as it was. `before` is the share Infinigen's plants covered, measured with groundCover on the
// last run with them (procgen-studio#98's "old"). The cover has to come within a fifth of it.
const coversAs = (before: number) => (share: number) => Math.abs(share / before - 1) < 0.2;

test('Plants scatter on the generated terrain, stand on it by their stems, cover it as before and follow the scatter seed', async () => {
  const out = await mkdtemp(join(tmpdir(), 'groundcover-'));
  try {
    const file: SavedFile = await read(join(root, 'projects/geometry/groundcover.workflow.json'));
    async function scatter() {
      const placed = await bakeScatter(file, out);
      expect(placed.instances.length).toBeGreaterThan(20);
      // An instance stands where its mesh's origin is, so the stem has to stand on the ground over the origin (Foot on
      // Ground) for the plant to stand on the terrain by its stem. Infinigen's plant had the middle of its bounding box
      // there, and its stem 7.5 cm to the side: the same plant moved that far must miss.
      const stemAtOrigin = (contact: ReturnType<typeof floorContact>) => contact.nearest < 0.02 && contact.quarters === 4;
      expect(stemAtOrigin(floorContact(placed.plant))).toBe(true);
      expect(stemAtOrigin(floorContact(placed.plant.map(triangle => triangle.map(([px, py, pz]) => [px + 0.075, py, pz]) as Triangle)))).toBe(false);
      // Scale is 1.5 in the saved graph. The control is the same plants at Scale 1, which they had before: two thirds
      // as large, they cover under half of what Infinigen's did.
      return { positions: placed.instances.map(instance => instance.translation), cover: groundCover(placed), coverAtScale1: groundCover(placed, 1 / 1.5) };
    }
    const original = await scatter();
    // Infinigen's plants covered 14.8 % of this patch.
    expect(coversAs(0.148)(original.cover)).toBe(true);
    expect(coversAs(0.148)(original.coverAtScale1)).toBe(false);
    expect(await scatter()).toEqual(original);
    file.document.nodes.find(node => node.id === 'scatter')!.data.seed = 73;
    expect((await scatter()).positions).not.toEqual(original.positions);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
  // Three bakes from fresh caches. On the shared machine at load 50 to 100 one of them takes over 100 s.
}, 900_000);

test('Woodland\'s trees have their crowns on their trunks, and its understory stands on the terrain and covers it as before', async () => {
  const out = await mkdtemp(join(tmpdir(), 'woodland-'));
  try {
    const file: SavedFile = await read(join(root, 'projects/geometry/woodland.workflow.json'));
    // The understory follows the terrain's normal, so its plants are turned.
    const placed = await bakeScatter(file, out, { turned: true });
    expect(placed.instances.length).toBeGreaterThan(200);
    expect((placed.instances as (Instance & { rotation: Quaternion })[]).some(({ rotation: [x, y, z] }) => Math.abs(x) + Math.abs(y) + Math.abs(z) > 1e-3)).toBe(true);
    // Scale is 3 in the saved graph. Infinigen's plants covered 61.3 % of this ground, a closed carpet. The control
    // is the same plants at Scale 1.85, which they had before: they cover half of that.
    expect(coversAs(0.613)(groundCover(placed))).toBe(true);
    expect(coversAs(0.613)(groundCover(placed, 1.85 / 3))).toBe(false);
    // Tree gives wood and leaves as two meshes. Both are placed on the points of one scatter, so a crown is where its
    // trunk is. A crown of the next tree is not.
    const trunks = await placed.stand('grove'), crowns = await placed.stand('crowns');
    expect(trunks.length).toBe(5);
    expect(crowns).toEqual(trunks);
    expect(crowns.toReversed()).not.toEqual(trunks);
    // The crowns wear the leaves of Dress Leaves, cut out of their cards.
    expect((await placed.look('crowns')).map(({ name, alphaMode }) => [name, alphaMode])).toEqual([['Hornbeam Sprig', 'MASK']]);
    expect(trunks.every(({ translation }) => distanceToMesh(translation, placed.ground) < 1e-4)).toBe(true);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
  // One bake from a fresh cache, with the tree in it.
}, 900_000);

