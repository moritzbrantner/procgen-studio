// Run with the stock family in GEOMETRY_ASSET_TOOLING and its Blender.
import { expect, test } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openProject } from '../projects/geometry/project.ts';
import { bounds, glbTriangles, parseGlb, type Vec3 } from './geometry-glb.ts';
import type { SavedFile, SavedGraph } from './graph.ts';

type Box = { id?: string; min: Vec3; max: Vec3 };
type Part = Box & { shape: string; boxes: Box[]; triangles: number };

const root = resolve(import.meta.dir, '..');
const read = async (path: string) => JSON.parse(await readFile(path, 'utf8'));
const assets = process.env.GEOMETRY_ASSET_TOOLING ?? join(root, '.producers/asset-tooling');

test('Stock assemblies keep the display, contact and combat surfaces separate', async () => {
  const out = await mkdtemp(join(tmpdir(), 'parts-'));
  try {
    const project = await openProject({ out, 'producer-cache': process.env.GAME_PARTS_CACHE ?? join(out, 'cache') }, root);
    async function bake(game: string, change: (graph: SavedGraph) => void = () => {}) {
      const file: SavedFile = await read(join(root, 'projects/geometry/game-parts', game + '.workflow.json'));
      change(file.document);
      const dir = await project.bake(project.compile(JSON.stringify(file)), crypto.randomUUID());
      const target = join(dir, 'finished');
      const result = Bun.spawnSync(['bun', join(assets, 'scripts/finish-stock.ts'), dir, target]);
      if (result.exitCode) throw new Error(result.stderr.toString());
      const parts = {} as Record<'display' | 'collision' | 'hurt' | 'hit', Part>;
      for (const { role, path, shape, boxes } of (await read(join(target, 'parts.json'))).files) {
        const bytes = await readFile(join(target, path));
        const triangles = glbTriangles(bytes);
        if (role === 'display') {
          expect(triangles.length).toBeLessThanOrEqual(512);
          const { json } = parseGlb(bytes);
          for (const p of json.meshes[0]!.primitives) {
            expect(p.attributes.TEXCOORD_0).toBeDefined();
            expect(p.attributes.TANGENT).toBeDefined();
            const material = json.materials![p.material!]!;
            expect(material.normalTexture!.index).toBeDefined();
            expect(material.pbrMetallicRoughness.baseColorTexture!.index).toBeDefined();
          }
        } else if (shape === 'compound') {
          expect(triangles.length).toBe(12 * boxes.length);
          // Match the eight corners of each primitive against the actual exported mesh.
          const keys = (points: readonly Vec3[]) => [...new Set(points.map(p => p.map(n => Math.round(n * 1e5)).join(',')))].sort();
          const corners = (boxes as Box[]).flatMap(({ min, max }) => Array.from({ length: 8 }, (_, mask) =>
            min.map((v, axis) => mask & (1 << axis) ? max[axis]! : v) as Vec3));
          expect(keys(triangles.flat())).toEqual(keys(corners));
        } else if (shape === 'cylinder-x') {
          expect(triangles.length).toBe(44);
          const radii = triangles.flat().map(([, y, z]) => Math.hypot(y, z));
          expect(Math.max(...radii) - Math.min(...radii)).toBeLessThan(.0001);
        } else expect(triangles.length).toBe(12);
        parts[role as keyof typeof parts] = { shape, boxes, ...bounds(triangles.flat()), triangles: triangles.length };
      }
      expect(parts.collision).toBeDefined();
      return parts;
    }
    const shield = await bake('crusader-shield');
    expect(shield.hurt.shape).toBe('cylinder-x');
    expect(shield.collision.max[1]).toBeCloseTo(.33, 4);
    expect(shield.display.min[0]).toBeLessThan(shield.hurt.min[0]);
    const chair = await bake('household-chair');
    expect(chair.display.max[1]).toBeCloseTo(.88, 4);
    expect(chair.collision.boxes.find(b => b.id === 'seat-frame-box')!.max[1]).toBeCloseTo(.46, 4);
    const buffers = await bake('railhead-buffers');
    expect(buffers.collision.min[0]).toBeCloseTo(-1.1575, 4);
    // A clear box must fit through the gap, and the same box shifted into a pier must be stopped.
    function clear(boxes: readonly Box[], x: number, halfWidth: number, low: number, high: number, from = -1, to = 1) {
      return !boxes.some(({ min, max }) => min[0] < x + halfWidth && max[0] > x - halfWidth &&
        min[1] < high && max[1] > low && min[2] < to && max[2] > from);
    }
    for (const [game, halfWidth, high] of [['siege-gate', 1.199, 2.5], ['shade-arch', .42, 1.55], ['race-master-finish', 7.549, 7.349]] as const) {
      const { collision } = await bake(game);
      expect(clear(collision.boxes, 0, halfWidth, .01, high)).toBeTrue();
      expect(clear(collision.boxes, .1, halfWidth, .01, high)).toBeFalse();
      expect(clear([collision], 0, halfWidth, .01, high)).toBeFalse();
    }
    const container = await bake('dustline-container');
    expect(clear(container.collision.boxes, 0, 1, .12, 2.4, -2.7, 4)).toBeTrue();
    expect(clear(container.collision.boxes, 0, 1, .12, 2.4, -3, 4)).toBeFalse();
    await expect(bake('shade-arch', graph => {
      graph.edges.find(edge => edge.targetNodeId === 'collision')!.sourceNodeId = 'west-pier';
    })).rejects.toThrow('expects only Part Bounds inputs');

    const mace = await bake('crusader-mace');
    expect(mace.hit.max[1]).toBeCloseTo(.72, 4);
    expect(mace.hit.min[1]).toBeGreaterThan(.58);
    expect(mace.hit.max[0]).toBeCloseTo(.0445, 4);
    const fewer = await bake('crusader-mace', graph => {
      graph.nodes.find(n => n.id === 'flange-ring')!.data.count = 4;
    });
    expect(fewer.display.triangles).toBe(mace.display.triangles - 48);
    expect(fewer.hit).toEqual(mace.hit);
    const truck = await bake('dustline-wheel');
    const cart = await bake('siege-wheel');
    expect(truck.collision.max[1]).toBeCloseTo(.695, 4);
    expect(cart.collision.max[1]).toBeCloseTo(.42, 4);
    expect(cart.hurt.max[1]).toBeLessThan(.13);
    const wider = await bake('siege-wheel', graph => {
      graph.nodes.find(n => n.id === 'iron-tyre')!.data.size = [1, 1, .105];
    });
    expect(wider.collision.max[1]).toBeCloseTo(.5, 4);
    expect(wider.hurt).toEqual(cart.hurt);
    const table = await bake('household-table');
    expect(table.display.max[1]).toBeCloseTo(.75, 4);
    expect(table.display.min[1]).toBeCloseTo(0, 4);
    expect(table.display.max[0]).toBeCloseTo(.75, 4);
    const clock = await bake('shade-clock');
    expect(clock.display.min[1]).toBeCloseTo(-.72, 4);
    const signal = await bake('railhead-signal');
    expect(signal.collision.max[2]).toBeCloseTo(.75, 4);
    expect(signal.display.min[2]).toBeLessThan(-3.8);
    const cone = await bake('race-master-cone');
    expect(cone.collision.max[1]).toBeCloseTo(.7435, 4);
    const sword = await bake('crusader');
    expect(sword.hit.max[1]).toBeCloseTo(.86, 4);
    expect(sword.hit.min[1]).toBeCloseTo(.076, 4);
    expect(sword.collision.max[0]).toBeCloseTo(.095, 4);
    const ram = await bake('siege');
    expect(ram.hit.min[2]).toBeCloseTo(2.95, 4);
    expect(ram.hit.max[2]).toBeCloseTo(3.3, 4);
    expect(ram.hurt.max[2]).toBeLessThan(ram.hit.min[2]);
    const drum = await bake('dustline');
    expect(drum.hurt.max[1]).toBeCloseTo(.9, 4);
    expect(drum.collision.max[0]).toBeGreaterThan(drum.hurt.max[0]);
    for (const game of ['household', 'railhead', 'shade', 'race-master']) {
      const parts = await bake(game);
      expect(Object.keys(parts)).toEqual(['display', 'collision']);
    }
    const shelves = await bake('household');
    expect(await bake('household')).toEqual(shelves);
    const shorter = await bake('household', graph => {
      for (const node of graph.nodes) if (['shelf-row', 'trim-row'].includes(node.id)) node.data.count = 4;
    });
    expect(shorter.display.triangles).toBe(shelves.display.triangles - 48);
    expect(shorter.collision).toEqual(shelves.collision);
    // Negative control. A guard wired to Hit must miss the tip.
    const wrong = await bake('crusader', graph => {
      graph.edges.find(edge => edge.targetNodeId === 'hit')!.sourceNodeId = 'guard';
    });
    expect(wrong.hit.max[1]).toBeLessThan(.08);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
}, 900000);
