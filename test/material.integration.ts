// Explicit acceptance of materials in a graph with the real producer and Blender: Rock Field and Stone Material → Set
// Material → Simplify Mesh → Bake Maps in one Studio run. The baked maps are read from the GLB with test/geometry-glb.ts,
// without the producer or the viewer, and compared with what the material groups promise: Color is the mean colour and
// Roughness the mean roughness. It needs none of the outside tools. It is not part of `bun test ./test`:
//
//   ASSET_TOOLING_BLENDER=/abs/blender bun test ./test/material.integration.ts
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { groupKind, replaceGeometryNode } from '../projects/geometry/catalog.ts';
import { openProject, type GeometryProject } from '../projects/geometry/project.ts';
import { pinnedCheckout } from '../src/producers.ts';
import { bakedSurface, parseGlb, type GltfJson } from './geometry-glb.ts';
import { producerCopy } from './producer-copy.ts';
import type { SavedFile, SavedNode, SavedStep } from './graph.ts';

const root = resolve(import.meta.dir, '..');
const assets = resolve(process.env.GEOMETRY_ASSET_TOOLING ?? pinnedCheckout('asset-tooling'));
const read = (path: string) => Bun.file(path).json();
const saved: SavedFile = await read(join(root, 'projects/geometry/material-cliffs.workflow.json'));
const node = (graph: SavedFile, id: string) => graph.document.nodes.find(item => item.id === id)!;
// A smaller map than the saved graph's bakes faster and holds the same means.
node(saved, 'baked').data.texture_size = 512;
const authored = (graph: SavedFile) => node(graph, 'stone').data;
let out: string, project: GeometryProject, first: Awaited<ReturnType<typeof bake>>;

async function bake(graph: SavedFile, from = project) {
  const dir = await from.bake(from.compile(JSON.stringify(graph)), crypto.randomUUID());
  const nodes: Record<string, SavedStep> = Object.fromEntries((await read(join(dir, 'geometry.json'))).nodes.map((entry: SavedStep) => [entry.id, entry]));
  const glb = async (id: string) => new Uint8Array(await Bun.file(join(dir, nodes[id]!.outputs[0]!.glb.path)).arrayBuffer());
  return { dir, nodes, glb, baked: await glb('baked'), cache: Object.fromEntries(Object.entries(nodes).map(([id, entry]) => [id, entry.cache])) };
}

/** Throws unless the baked maps show the material: its mean colour and roughness, and a pattern in both. */
function checkMaterial(bytes: Uint8Array, { color, roughness }: SavedNode['data']) {
  const surface = bakedSurface(bytes);
  for (let channel = 0; channel < 3; channel += 1) {
    expect(Math.abs(surface.color[channel]! / color[channel] - 1), `mean colour ${surface.color} for ${color}`).toBeLessThan(0.2);
    expect(surface.spread.color[channel]! / color[channel], 'the colour has a pattern').toBeGreaterThan(0.05);
  }
  expect(Math.abs(surface.roughness - roughness), `mean roughness ${surface.roughness} for ${roughness}`).toBeLessThan(0.08);
  expect(surface.spread.roughness, 'the roughness has a pattern').toBeGreaterThan(0.01);
  return surface;
}

beforeAll(async () => {
  out = await mkdtemp(join(tmpdir(), 'material-cliffs-'));
  project = await openProject({ out }, root);
  first = await bake(saved);
}, 900_000);
afterAll(() => rm(out, { recursive: true, force: true }));

test('a material reaches the baked maps of the mesh it was set on', async () => {
  expect(new Set(Object.values(first.cache))).toEqual(new Set(['miss']));
  expect(first.nodes.stone!.outputs).toEqual([expect.objectContaining({ socket: 'Material', material: true, description: 'Stone Material' })]);
  // Until the bake the whole field has the one material as a plain colour.
  expect(parseGlb(await first.glb('rock-field')).json.materials!.length).toBeGreaterThan(3);
  for (const id of ['dressed', 'simplified']) {
    const { materials } = parseGlb(await first.glb(id)).json as Required<GltfJson>;
    expect(materials).toHaveLength(1);
    expect(materials[0]!.pbrMetallicRoughness.baseColorTexture).toBeUndefined();
    materials[0]!.pbrMetallicRoughness.baseColorFactor!.forEach((value, i) => expect(value).toBeCloseTo(authored(saved).color[i], 5));
  }
  checkMaterial(first.baked, authored(saved));
  // The kit's preview list has the meshes, not the material.
  const kit = await read(join(first.dir, 'manifest.json'));
  expect(kit.assets.map((asset: { key: string }) => asset.key)).toEqual(['terrain', 'boulder', 'rock-field', 'dressed', 'simplified', 'baked']);
});

test('the same graph gives the same bytes, from the cache and from Blender', async () => {
  const again = await bake(saved);
  expect(new Set(Object.values(again.cache))).toEqual(new Set(['hit']));
  expect(Bun.hash(again.baked)).toBe(Bun.hash(first.baked));
  const cold = await openProject({ out, 'producer-cache': join(out, 'cold-cache') }, root);
  const rebuilt = await bake(saved, cold);
  expect(new Set(Object.values(rebuilt.cache))).toEqual(new Set(['miss']));
  for (const id of Object.keys(first.nodes)) expect(rebuilt.nodes[id]!.outputs.map(output => output.glb.sha256)).toEqual(first.nodes[id]!.outputs.map(output => output.glb.sha256));
}, 900_000);

test('another colour, and then another roughness, each move only their own map, and rerun only Set Material and the steps after it', async () => {
  const reran: typeof first.cache = { terrain: 'hit', boulder: 'hit', 'rock-field': 'hit', stone: 'miss', dressed: 'miss', simplified: 'miss', baked: 'miss' };
  const recolored = structuredClone(saved);
  authored(recolored).color = [0.12, 0.2, 0.34, 1];
  const colored = await bake(recolored);
  expect(colored.cache).toEqual(reran);
  const before = checkMaterial(first.baked, authored(saved)), after = checkMaterial(colored.baked, authored(recolored));
  // The seed's pattern is the same, so each channel moves by the ratio of the authored colours.
  for (let channel = 0; channel < 3; channel += 1) {
    const ratio = authored(recolored).color[channel] / authored(saved).color[channel];
    expect(Math.abs(after.color[channel]! / before.color[channel]! / ratio - 1)).toBeLessThan(0.05);
  }
  expect(after.roughness).toBeCloseTo(before.roughness, 3);

  const smoother = structuredClone(recolored);
  authored(smoother).roughness = 0.45;
  const smoothed = await bake(smoother);
  expect(smoothed.cache).toEqual(reran);
  const last = checkMaterial(smoothed.baked, authored(smoother));
  last.color.forEach((value, channel) => expect(value).toBeCloseTo(after.color[channel]!, 3));
  // Each check tells the other run's material from its own.
  expect(() => checkMaterial(first.baked, authored(recolored))).toThrow(/mean colour/);
  expect(() => checkMaterial(colored.baked, authored(saved))).toThrow(/mean colour/);
  expect(() => checkMaterial(smoothed.baked, authored(recolored))).toThrow(/mean roughness/);
}, 900_000);

test('another material group takes the same place in the graph', async () => {
  const document = replaceGeometryNode(saved.document, project.catalog, 'stone', groupKind('Plaster Material'), { settings: { size: 4, seed: 3 } });
  const plaster = { ...saved, document } as SavedFile;
  expect(node(plaster, 'stone').label).toBe('Plaster Material');
  const run = await bake(plaster);
  expect(run.cache).toMatchObject({ terrain: 'hit', 'rock-field': 'hit', dressed: 'miss', baked: 'miss' });
  // Plaster's stains darken it, so its colour is judged by the hue: the ratios between the channels.
  const { color, spread, roughness } = bakedSurface(run.baked), wanted = authored(plaster);
  for (const channel of [1, 2]) expect(Math.abs(color[channel]! / color[0] / (wanted.color[channel] / wanted.color[0]) - 1)).toBeLessThan(0.05);
  expect(Math.abs(roughness - wanted.roughness)).toBeLessThan(0.08);
  expect(spread.color[0]).toBeGreaterThan(0.02);
}, 900_000);

test('the map check catches a material that the bake ignores', async () => {
  // The bake reads the field as it was before Set Material.
  const bypassed = structuredClone(saved);
  bypassed.document.edges.find(edge => edge.targetNodeId === 'baked' && edge.targetPortId === 'detailed')!.sourceNodeId = 'rock-field';
  const ignored = await bake(bypassed);
  expect(() => checkMaterial(ignored.baked, authored(saved))).toThrow(/mean colour|pattern/);
  // The producer's bake with its roughness link cut: the plain roughness comes out, so only the pattern is missing.
  const cut = await producerCopy(assets, join(out, 'cut-link'), 'adapters/blender/mesh_operations/shared/shader_materials.py', [['"Roughness": "Roughness", ', '']]);
  const broken = await bake(saved, await openProject({ out, 'asset-tooling': cut }, root));
  expect(broken.cache).toMatchObject({ dressed: 'hit', simplified: 'hit', baked: 'miss' });
  expect(() => checkMaterial(broken.baked, authored(saved))).toThrow(/the roughness has a pattern/);
}, 900_000);

test('a material wired into geometry, geometry into a material and an open material input are refused before Blender', async () => {
  const files = async () => (await readdir(join(out, '.geometry-cache'), { recursive: true })).sort();
  const runs = async () => existsSync(join(out, 'runs')) ? (await readdir(join(out, 'runs'))).sort() : [];
  const before = [await files(), await runs()];
  const wired = (target: string, port: string, source: string, sourcePort: string) => {
    const graph = structuredClone(saved);
    Object.assign(graph.document.edges.find(edge => edge.targetNodeId === target && edge.targetPortId === port)!, { sourceNodeId: source, sourcePortId: sourcePort });
    return graph;
  };
  await expect(bake(wired('dressed', 'mesh', 'stone', 'material'))).rejects.toThrow('Stone Material → Material (shader · material) cannot feed Set Material → Mesh (geometry · mesh)');
  await expect(bake(wired('dressed', 'material', 'boulder', 'mesh'))).rejects.toThrow('Boulder → Mesh (geometry · mesh) cannot feed Set Material → Material (shader · material)');
  const open = structuredClone(saved);
  open.document.edges = open.document.edges.filter(edge => edge.targetPortId !== 'material');
  await expect(bake(open)).rejects.toThrow("Set Material (dressed): Set Material: material 'Material' is not bound; connect the output of a material group");
  expect([await files(), await runs()]).toEqual(before);
}, 60_000);
