// Explicit acceptance of the baked cliffs graph with the real producer and Blender: Rock Field → Simplify Mesh → Bake
// Maps in one Studio run. The GLBs are read here, without the producer or the viewer. Every node is a group or an
// operation of our own, so it needs none of the outside tools. It is not part of `bun test ./test`:
//
//   ASSET_TOOLING_BLENDER=/abs/blender bun test ./test/bake.integration.ts
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { readdir, mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { openProject, type GeometryProject } from '../projects/geometry/project.ts';
import { bounds, glbTriangles, parseGlb, type GltfJson } from './geometry-glb.ts';
import type { SavedFile, SavedStep } from './graph.ts';

const root = resolve(import.meta.dir, '..');
const read = (path: string) => Bun.file(path).json();
const saved: SavedFile = await read(join(root, 'projects/geometry/baked-cliffs.workflow.json'));
const node = (graph: SavedFile, id: string) => graph.document.nodes.find(item => item.id === id)!;
let out: string, project: GeometryProject, first: Awaited<ReturnType<typeof bake>>;

async function bake(graph: SavedFile, events: string[] = []) {
  const dir = await project.bake(project.compile(JSON.stringify(graph)), crypto.randomUUID(), event => events.push(event));
  const nodes: Record<string, SavedStep> = Object.fromEntries((await read(join(dir, 'geometry.json'))).nodes.map((entry: SavedStep) => [entry.id, entry]));
  const mesh = async (id: string) => new Uint8Array(await Bun.file(join(dir, nodes[id]!.outputs[0]!.glb.path)).arrayBuffer());
  return { dir, nodes, field: await mesh('rock-field'), simplified: await mesh('simplified'), baked: await mesh('baked'),
    cache: Object.fromEntries(Object.entries(nodes).map(([id, entry]) => [id, entry.cache])) };
}

/** What the baked GLB must hold: one material, marked object space, with three different square PNG maps. */
function checkMaps(bytes: Uint8Array, size: number) {
  const { json, bin } = parseGlb(bytes);
  expect(json.materials).toHaveLength(1);
  const [material] = json.materials as [NonNullable<GltfJson['materials']>[number]];
  expect(material.extras).toEqual({ normalMapSpace: 'object' });
  const slots = [material.normalTexture, material.pbrMetallicRoughness.baseColorTexture, material.pbrMetallicRoughness.metallicRoughnessTexture];
  const images = slots.map(slot => {
    const { byteOffset = 0, byteLength } = json.bufferViews[json.images[json.textures[slot!.index]!.source]!.bufferView]!;
    const png = bin.slice(byteOffset, byteOffset + byteLength);
    const header = new DataView(png.buffer, png.byteOffset);
    expect([header.getUint32(16), header.getUint32(20)]).toEqual([size, size]);
    return Bun.hash(png);
  });
  expect(new Set(images).size).toBe(3);
  expect(json.meshes[0]!.primitives.every(primitive => primitive.attributes.TEXCOORD_0 !== undefined)).toBe(true);
}

beforeAll(async () => {
  out = await mkdtemp(join(tmpdir(), 'baked-cliffs-'));
  project = await openProject({ out }, root);
  first = await bake(saved);
}, 900_000);
afterAll(() => rm(out, { recursive: true, force: true }));

test('the graph generates, simplifies and bakes one rock field in one run', () => {
  expect(first.cache).toEqual({ terrain: 'miss', boulder: 'miss', 'rock-field': 'miss', simplified: 'miss', baked: 'miss' });
  const field = glbTriangles(first.field), low = glbTriangles(first.simplified), baked = glbTriangles(first.baked);
  const budget = node(saved, 'simplified').data.triangles;
  expect(field.length).toBeGreaterThan(budget * 3);
  expect(low.length).toBeLessThanOrEqual(budget * 1.03);
  expect(low.length).toBeGreaterThan(budget * 0.8);
  expect(baked.length).toBe(low.length);
  const [before, after] = [bounds(field.flat()), bounds(baked.flat())];
  for (let axis = 0; axis < 3; axis += 1) {
    expect(Math.abs(before.min[axis]! - after.min[axis]!)).toBeLessThan(0.36);
    expect(Math.abs(before.max[axis]! - after.max[axis]!)).toBeLessThan(0.36);
  }
  expect(parseGlb(first.field).json.materials!.length).toBeGreaterThan(3);
  checkMaps(first.baked, node(saved, 'baked').data.texture_size);
  // The check tells an unbaked mesh from a baked one.
  expect(() => checkMaps(first.simplified, 1024)).toThrow();
});

test('a new triangle budget reruns the simplification and the bake only; the same graph reruns nothing', async () => {
  const again = await bake(saved);
  expect(new Set(Object.values(again.cache))).toEqual(new Set(['hit']));
  expect(Bun.hash(again.baked)).toBe(Bun.hash(first.baked));
  const graph = structuredClone(saved);
  node(graph, 'simplified').data.triangles = 3000;
  const smaller = await bake(graph);
  expect(smaller.cache).toEqual({ terrain: 'hit', boulder: 'hit', 'rock-field': 'hit', simplified: 'miss', baked: 'miss' });
  expect(glbTriangles(smaller.baked).length).toBeLessThanOrEqual(3090);
  expect(Bun.hash(smaller.baked)).not.toBe(Bun.hash(first.baked));
  const larger = structuredClone(saved);
  node(larger, 'baked').data.texture_size = 512;
  const map = await bake(larger);
  expect(map.cache).toEqual({ terrain: 'hit', boulder: 'hit', 'rock-field': 'hit', simplified: 'hit', baked: 'miss' });
  checkMaps(map.baked, 512);
}, 900_000);

test('wrong graphs publish nothing', async () => {
  const runs = async () => existsSync(join(out, 'runs')) ? (await readdir(join(out, 'runs'))).length : 0;
  const before = await runs();
  // A curve into Simplify Mesh is refused when the graph is compiled, before Blender.
  const curve = structuredClone(saved);
  const spiral = project.catalog.templates.find(item => item.label === 'Spiral')!;
  curve.document.nodes.push({ id: 'spiral', kind: spiral.kind, label: spiral.label, data: spiral.data, x: 0, y: 600, inputs: spiral.inputs, outputs: spiral.outputs });
  Object.assign(curve.document.edges.find(item => item.targetNodeId === 'simplified')!, { sourceNodeId: 'spiral', sourcePortId: 'curve' });
  expect(() => project.compile(JSON.stringify(curve))).toThrow(/cannot feed Simplify Mesh → Mesh/);
  // A baked rock cannot go back into a group that would turn it.
  const turned = structuredClone(saved);
  turned.document.nodes.push({ ...structuredClone(node(saved, 'rock-field')), id: 'second-field', label: 'Second field' });
  turned.document.edges.push(...([['baked', 'rock'], ['terrain', 'terrain']] as const).map(([from, to]) => ({
    ...turned.document.edges[0]!, id: `second-${to}`, sourceNodeId: from, sourcePortId: 'mesh', targetNodeId: 'second-field', targetPortId: to })));
  await expect(bake(turned)).rejects.toThrow(/bake after the groups/);
  // A budget the stones cannot reach.
  const tiny = structuredClone(saved);
  node(tiny, 'simplified').data.triangles = 16;
  await expect(bake(tiny)).rejects.toThrow(/above the budget of 16/);
  expect(await runs()).toBe(before);
}, 900_000);
