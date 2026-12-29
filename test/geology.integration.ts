// Explicit Studio acceptance with the real Blender producer and independently decoded GLBs.
import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { openProject } from '../projects/geometry/project.ts';
import { glbTriangles, meshTriangles, parseGlb, type Triangle, type Vec3 } from './geometry-glb.ts';
import type { SavedFile } from './graph.ts';

const root = resolve(import.meta.dir, '..');
const read = (path: string) => Bun.file(path).json();
const bytes = (path: string) => Bun.file(path).bytes();
const key = (p: Vec3) => p.join(',');
const vertices = (triangles: readonly Triangle[]) => new Map(triangles.flat().map(p => [key(p), p]));

// GLB duplicates vertices at material and shading seams. Compare geometric boundary edges.
function boundary(triangles: readonly Triangle[]) {
  const edges = new Set<string>();
  for (const triangle of triangles) {
    for (let i = 0; i < 3; i++) {
      const pair = [key(triangle[i]!), key(triangle[(i + 1) % 3]!)].sort().join('/');
      if (!edges.delete(pair)) edges.add(pair);
    }
  }
  return [...edges].sort();
}

function heightAt([x, , z]: Vec3, terrain: readonly Triangle[]) {
  for (const [a, b, c] of terrain) {
    if (x < Math.min(a[0], b[0], c[0]) || x > Math.max(a[0], b[0], c[0]) ||
        z < Math.min(a[2], b[2], c[2]) || z > Math.max(a[2], b[2], c[2])) continue;
    const cross = (p: Vec3, q: Vec3) => (p[0] - a[0]) * (q[2] - a[2]) - (p[2] - a[2]) * (q[0] - a[0]);
    const q: Vec3 = [x, 0, z];
    const u = cross(q, c) / cross(b, c), v = cross(b, q) / cross(b, c);
    if (u >= -1e-6 && v >= -1e-6 && u + v <= 1.000001) return a[1] + u * (b[1] - a[1]) + v * (c[1] - a[1]);
  }
  throw new Error('Stone extends beyond terrain');
}

function checkStones(surface: readonly Triangle[], field: readonly Triangle[], stone: readonly Triangle[]) {
  const ground = vertices(surface);
  const fragments = field.filter(face => !ground.has(key(face[0])));
  expect(field.length - fragments.length).toBe(surface.length);
  expect(fragments.length % stone.length).toBe(0);
  expect(fragments.length).toBeGreaterThan(stone.length * 5);
  // Recover connected pieces without assuming triangle order.
  const neighbors = new Map<string, Vec3[]>();
  for (const triangle of fragments) for (const p of triangle) {
    if (!neighbors.has(key(p))) neighbors.set(key(p), []);
    neighbors.get(key(p))!.push(...triangle);
  }
  const pieces: Vec3[][] = [];
  for (const face of fragments) {
    if (!neighbors.has(key(face[0]))) continue;
    const stack: Vec3[] = [...face], points: Vec3[] = [];
    while (stack.length) {
      const p = stack.pop()!, id = key(p);
      if (!neighbors.has(id)) continue;
      stack.push(...neighbors.get(id)!);
      neighbors.delete(id);
      points.push(p);
    }
    pieces.push(points);
  }
  expect(pieces.length).toBe(fragments.length / stone.length);
  function embedded(points: readonly Vec3[]) {
    let below = false, above = false;
    for (const point of points) {
      const offset = point[1] - heightAt(point, surface);
      below ||= offset < -0.001;
      above ||= offset > 0.001;
      if (above && below) return;
    }
    throw new Error('Stone does not cross the ground');
  }
  for (const points of pieces) embedded(points);
  expect(() => embedded(pieces[0]!.map(([x, y, z]) => [x, y + 100, z]))).toThrow('does not cross');
}

for (const name of ['limestone-cliffs', 'mesa-scree']) test(name + ' retains bedded rocks, terrain and perimeter across the real pipeline', async () => {
  const out = await mkdtemp(join(tmpdir(), 'rock-field-'));
  try {
    const file: SavedFile = await read(join(root, 'projects/geometry', name + '.workflow.json'));
    const bake = async (settings: object, lods = false) => {
      const graph = structuredClone(file);
      Object.assign(graph.document.nodes.find(n => n.id === 'rock-field')!.data, settings);
      const project = await openProject({ out, collision: lods ? join(root, 'projects/geometry/geology.collision.json') : undefined, 'producer-cache': join(out, crypto.randomUUID()) }, root);
      const dir = await project.bake(project.compile(JSON.stringify(graph)), crypto.randomUUID());
      const manifest = await read(join(dir, 'manifest.json'));
      const mesh = (id: string) => bytes(join(dir, manifest.assets.find((asset: { key: string }) => asset.key === id).path));
      return { dir, field: await mesh('rock-field'), terrain: await mesh('terrain'), rock: await mesh('boulder') };
    };
    const source = await bake({}, true);
    const terrain = glbTriangles(source.terrain), field = glbTriangles(source.field);
    checkStones(terrain, field, glbTriangles(source.rock));
    const perimeter = boundary(terrain);
    expect(perimeter.length).toBeGreaterThan(100);
    const kit = join(source.dir, 'lods');
    const levels = (await read(join(kit, 'manifest.json'))).assets.filter((a: { key: string }) => a.key === 'rock-field');
    expect(levels.length).toBe(4);
    const names = parseGlb(source.field).json.materials!.map(m => m.name);
    for (const material of ['Upland turf', 'Weathered soil', 'Exposed limestone', 'Shale bed', 'Fallen limestone'])
      expect(names).toContain(material);
    const delivered = new Map<string, Triangle[]>();
    let previous = Infinity;
    for (const level of levels) {
      const json = await read(join(kit, level.path));
      expect(json.buffers).toHaveLength(1);
      const bin = await bytes(join(kit, json.buffers[0].uri));
      const triangles = meshTriangles({ json, bin });
      delivered.set(level.variant, triangles);
      expect(triangles.length).toBeGreaterThan(0);
      expect(triangles.length).toBeLessThan(field.length * 0.7);
      expect(json.meshes[0].primitives).toHaveLength(1);
      expect(json.materials).toHaveLength(1);
      const material = json.materials[0];
      expect(material.extras.normalMapSpace).toBe('object');
      for (const slot of [material.normalTexture, material.pbrMetallicRoughness.baseColorTexture,
        material.pbrMetallicRoughness.metallicRoughnessTexture]) {
        const image = json.images[json.textures[slot.index].source];
        expect((await bytes(join(kit, image.uri))).length).toBeGreaterThan(0);
      }
      expect(triangles.length).toBeLessThanOrEqual(previous / 2);
      previous = triangles.length;
      expect(boundary(triangles)).toEqual(perimeter);
    }
    const { models } = await read(join(source.dir, 'collision.json'));
    expect(models.boulder.variant).toBe('lod2');
    expect(models.boulder.body.triangles.length).toBeGreaterThan(4);
    expect(models.boulder.body.triangles.length).toBeLessThan(glbTriangles(source.rock).length);
    for (const id of ['terrain', 'rock-field']) {
      const { body, variant } = models[id];
      expect(variant).toBe('lod1');
      // Only faces with area in at least one coordinate plane can collide.
      const display = id === 'rock-field' ? delivered.get(variant)! : glbTriangles(await bytes(join(kit, id + '.lod1.glb')));
      const reference = display.filter(([a, b, c]) =>
        [0, 1, 2].some(i => {
          const j = (i + 1) % 3;
          return (b[i]! - a[i]!) * (c[j]! - a[j]!) !== (b[j]! - a[j]!) * (c[i]! - a[i]!);
        }));
      expect(reference.length).toBeGreaterThan(0);
      expect(body.triangles.length).toBe(reference.length);
      expect(body.triangles.every((face: number[], i: number) => face.every((index, j) =>
        key(body.vertices[index]) === key(reference[i]![j]!)))).toBe(true);
    }
    const digest = (data: Uint8Array) => new Bun.CryptoHasher('sha256').update(data).digest('hex');
    expect(digest((await bake({})).field)).toBe(digest(source.field));
    const moved = await bake({ seed: 319 });
    expect(digest(moved.terrain)).toBe(digest(source.terrain));
    expect(digest(moved.rock)).toBe(digest(source.rock));
    expect([...vertices(glbTriangles(moved.field)).keys()].sort()).not.toEqual([...vertices(field).keys()].sort());
    const bare = glbTriangles((await bake({ density: 0 })).field);
    expect([...vertices(bare).keys()].sort()).toEqual([...vertices(terrain).keys()].sort());
  } finally {
    await rm(out, { recursive: true, force: true });
  }
}, 900000);
