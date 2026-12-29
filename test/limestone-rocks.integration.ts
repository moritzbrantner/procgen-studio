// Explicit acceptance of the limestone rocks graph with the real producer and Blender: three sculpted pieces, each Bedded
// Rock → Simplify Mesh → Bake Rock Surface, then all three through Pack Atlas onto one material and one set of images,
// and through Grade Stone for the rock kits' colours.
// Atlas and grade are measured from the published GLBs with Asset Tooling's own test/atlas-measure.ts, and every file must be
// the one the producer's steps give for the kit's settings in a cache of their own. It needs the four rock scans
// (`git lfs pull` in asset-tooling, see its docs/limestone-rocks.md) and is not part of `bun test ./test`:
//
//   ASSET_TOOLING_BLENDER=/abs/blender heavy --gpu bun test ./test/limestone-rocks.integration.ts
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { openProject } from '../projects/geometry/project.ts';
import { pinnedCheckout } from '../src/producers.ts';
import type { GeometryProject } from '../projects/geometry/project.ts';
import type { SavedFile, SavedOutput, SavedStep } from './graph.ts';

const root = resolve(import.meta.dir, '..');
const assets = resolve(process.env.GEOMETRY_ASSET_TOOLING ?? pinnedCheckout('asset-tooling'));
const read = (path: string) => Bun.file(path).json();
// The kit's graph is a file of Asset Tooling, which builds the kit from it.
const saved: SavedFile = await read(join(assets, 'adapters/blender/limestone-rocks.workflow.json'));
const node = (graph: SavedFile, id: string) => graph.document.nodes.find(item => item.id === id)!;
const PIECES = ['outcrop-1', 'outcrop-2', 'ledge'];
const SIZE = 2048, MARGIN = 2;
type Run = Awaited<ReturnType<typeof bake>>;
type Made = { cache: string; outputs: Record<string, SavedOutput> };
type Rect = { x: number; y: number; edge: number };
// `measure` is a module of Asset Tooling's tests, which has no types here.
let out: string, project: GeometryProject, measure: any, studio: Run, own: Record<string, Made>;

async function bake(graph: SavedFile) {
  const dir = await project.bake(project.compile(JSON.stringify(graph)), crypto.randomUUID(), () => {});
  const nodes: Record<string, SavedStep> = Object.fromEntries((await read(join(dir, 'geometry.json'))).nodes.map((entry: SavedStep) => [entry.id, entry]));
  return { dir, nodes, manifest: await read(join(dir, 'manifest.json')) };
}
const output = (run: Run, id: string, socket: string) => run.nodes[id]!.outputs.find(item => item.socket === socket)!;
const glb = (run: Run, id: string, socket: string) => readFile(join(run.dir, output(run, id, socket).glb.path));
const digests = (outputs: readonly SavedOutput[]) => Object.fromEntries(outputs.filter(item => item.glb).map(item => [item.socket, item.glb.sha256]));
const runs = async () => existsSync(join(out, 'runs')) ? (await readdir(join(out, 'runs'))).length : 0;

beforeAll(async () => {
  out = await mkdtemp(join(tmpdir(), 'limestone-rocks-'));
  project = await openProject({ out, 'asset-tooling': assets }, root);
  measure = await import(pathToFileURL(join(assets, 'test/atlas-measure.ts')).href);
  const { runGeometryNodeGroup } = await import(pathToFileURL(join(assets, 'src/geometry-nodes.ts')).href);
  const { geometryFrom: from, runGeometryGraph } = await import(pathToFileURL(join(assets, 'src/geometry-graph.ts')).href);
  const { limestoneGraph, limestoneOutcropSteps } = await import(pathToFileURL(join(assets, 'src/limestone-outcrops.ts')).href);
  // The kit build's own way through the pieces of the graph, in a cache of its own: what a Studio run has to equal.
  async function steps() {
    const directory = join(out, 'own'), cacheDirectory = join(out, 'own-cache'), made: Record<string, Made> = {}, graph = await limestoneGraph();
    const run = (name: string, { group, values }: { group: string; values: object }, geometry: object) => runGeometryNodeGroup({ schemaVersion: 1, group, values, geometry },
      { outputDirectory: join(directory, name), baseDirectory: directory, cacheDirectory });
    for (const piece of PIECES) Object.assign(made, await runGeometryGraph(limestoneOutcropSteps(graph, piece), { directory, cacheDirectory }));
    made.atlas = await run('atlas', { group: 'Pack Atlas', values: { 'Atlas Size': SIZE, Margin: MARGIN } },
      Object.fromEntries(PIECES.map((piece, index) => [`Mesh ${index + 1}`, from(made[`${piece}-baked`])])));
    made.graded = await run('graded', { group: 'Grade Stone', values: {} },
      Object.fromEntries(PIECES.map((_, index) => [`Mesh ${index + 1}`, from(made.atlas, `Mesh ${index + 1}`)])));
    return made;
  }
  studio = await bake(saved);
  own = await steps();
}, 3_600_000);
afterAll(() => rm(out, { recursive: true, force: true }));

test('one run sculpts, reduces and bakes three pieces and packs them, byte for byte as the producer\'s own steps do', () => {
  expect(Object.keys(studio.nodes).sort()).toEqual(Object.keys(own).sort());
  for (const [id, result] of Object.entries(own)) {
    expect(studio.nodes[id]!.cache).toBe('miss');
    expect(result.cache).toBe('miss');
    const expected = Object.fromEntries(Object.entries(result.outputs).filter(([, made]) => made.summary.mesh).map(([socket, made]) => [socket, made.glb.sha256]));
    expect(Object.keys(expected).length).toBe(id === 'atlas' || id === 'graded' ? 3 : 1);
    expect(digests(studio.nodes[id]!.outputs.filter(item => item.summary?.mesh))).toEqual(expected);
  }
});

test('the three packed meshes share one material and atlas, each on a rectangle of its own with its own texels', async () => {
  const { KINDS, layoutProblems, movedBy, readBaked, rounded, uvError, wrongTexels } = measure;
  const before = await Promise.all(PIECES.map(async piece => readBaked(await glb(studio, `${piece}-baked`, 'Mesh'))));
  const packed = await Promise.all(PIECES.map(async (_, index) => readBaked(await glb(studio, 'atlas', `Mesh ${index + 1}`))));
  const rects = before.map((piece, index) => rounded(movedBy(piece.uv, packed[index].uv, SIZE)));
  // The kit's edges: 1024, 1024 and 512 pixels, none of them scaled.
  expect(rects.map(rect => rect.edge)).toEqual(before.map(piece => piece.maps.colour.width));
  expect(rects.map(rect => rect.edge)).toEqual([1024, 1024, 512]);
  expect(layoutProblems(Object.fromEntries(PIECES.map((piece, index) => [piece, { rect: rects[index], uv: packed[index].uv }])), SIZE, MARGIN)).toEqual([]);
  for (const [index, piece] of before.entries()) {
    const after = packed[index];
    expect(uvError(piece.uv, after.uv, rects[index], SIZE)).toBeLessThan(1e-3);
    const { read: count, ...wrong } = wrongTexels(piece, after);
    expect(count).toBeGreaterThan(10000);
    expect(wrong).toEqual({ colour: 0, normal: 0, rough: 0 });
    expect(after.position).toEqual(piece.position);
    expect(after.document.getRoot().listMaterials()).toHaveLength(1);
    for (const kind of KINDS) expect(Buffer.compare(after.images[kind], packed[0].images[kind])).toBe(0);
    expect(after.maps.colour.width).toBe(SIZE);
  }
  // Negative controls: the two outcrops are the same size, so swapped rectangles overlap nothing. Only the texels tell,
  // and so they do for a rectangle one pixel off. These rocks' roughness is one value everywhere, which cannot tell.
  const at = (piece: { uv: number[] }, rect: Rect) => piece.uv.map((value, i) => ((i % 2 ? rect.y : rect.x) + value * rect.edge) / SIZE);
  const wrong = (rect: Rect) => wrongTexels(before[0], { uv: at(before[0], rect), maps: packed[0].maps });
  for (const off of [wrong(rects[1]), wrong({ ...rects[0], x: rects[0].x + 1 })]) {
    expect(off.colour).toBeGreaterThan(0.9);
    expect(off.normal).toBeGreaterThan(0.9);
  }
  expect(wrong(rects[0])).toMatchObject({ colour: 0, normal: 0, rough: 0 });
  expect(layoutProblems({ a: { rect: rects[0], uv: packed[0].uv }, b: { rect: rects[0], uv: packed[1].uv } }, SIZE, MARGIN).join()).toMatch(/a overlaps b/);
  // The nine unconnected outputs are empty and are not offered as assets.
  expect(studio.nodes.atlas!.outputs.filter(item => item.summary?.mesh).map(item => item.socket)).toEqual(['Mesh 1', 'Mesh 2', 'Mesh 3']);
  expect(studio.manifest.assets.filter((asset: { key: string }) => asset.key.startsWith('atlas')).length).toBe(3);
}, 600_000);

test('the graded meshes keep their atlas and take the stone grade: muted colour, the same lightness, nothing else', async () => {
  const { KINDS, STONE_CHROMA, movedBy, pixelDifference, readBaked, rounded, stoneColour } = measure;
  const read = (id: string) => Promise.all(PIECES.map(async (_, index) => readBaked(await glb(studio, id, `Mesh ${index + 1}`))));
  const [packed, graded] = [await read('atlas'), await read('graded')];
  for (const [index, after] of graded.entries()) {
    const before = packed[index];
    for (const kind of ['normal', 'rough']) expect(Buffer.compare(after.images[kind], before.images[kind])).toBe(0);
    for (const kind of KINDS) expect(Buffer.compare(after.images[kind], graded[0].images[kind])).toBe(0);
    expect(after.position).toEqual(before.position);
    // A UV goes through glTF's flipped V and back, which costs float32 its last bit.
    expect(after.uv.length === before.uv.length && after.uv.every((value: number, i: number) => Math.abs(value - before.uv[i]) < 1e-6)).toBe(true);
    expect(after.document.getRoot().listMaterials()).toHaveLength(1);
  }
  // Measured on the ledge's own rectangle of the atlas, with Asset Tooling's measure, which does not use the grade's code.
  const baked = await readBaked(await glb(studio, 'ledge-baked', 'Mesh'));
  const { x, y, edge } = rounded(movedBy(baked.uv, packed[2].uv, SIZE));
  const part = ({ width, pixels }: { width: number; pixels: Uint8Array }) => {
    const cut = new Uint8Array(edge * edge * 4);
    for (let row = 0; row < edge; row++) cut.set(pixels.subarray(((y + row) * width + x) * 4, ((y + row) * width + x + edge) * 4), row * edge * 4);
    return { width: edge, height: edge, pixels: cut };
  };
  const [plain, stone] = [part(packed[0].maps.colour), part(graded[0].maps.colour)];
  const was = stoneColour(plain), is = stoneColour(stone);
  // The control: the ungraded moss and grass miss the limit the graded map meets.
  expect(was.chroma).toBeGreaterThan(2 * STONE_CHROMA);
  expect(is.chroma).toBeLessThanOrEqual(STONE_CHROMA);
  expect(is.speckle).toBeLessThan(was.speckle * 0.5);
  expect(is.lightness.reduce((most: number, value: number, i: number) => Math.max(most, Math.abs(value - was.lightness[i])), 0)).toBeLessThan(0.01);
  expect(pixelDifference(stone, plain).share).toBeGreaterThan(0.5);
  expect(studio.nodes.graded!.outputs.filter(item => item.summary?.mesh).map(item => item.socket)).toEqual(['Mesh 1', 'Mesh 2', 'Mesh 3']);
  expect(studio.manifest.assets.filter((asset: { key: string }) => asset.key.startsWith('graded')).length).toBe(3);
}, 600_000);

test('a repeat comes from the cache, and another seed for one piece runs that piece, the atlas and the grade again', async () => {
  const again = await bake(saved);
  for (const id of Object.keys(own)) {
    expect(again.nodes[id]!.cache).toBe('hit');
    expect(digests(again.nodes[id]!.outputs)).toEqual(digests(studio.nodes[id]!.outputs));
  }
  const graph = structuredClone(saved);
  node(graph, 'ledge').data.seed = 6111;
  const other = await bake(graph);
  for (const id of Object.keys(own)) {
    const changed = id.startsWith('ledge') || id === 'atlas' || id === 'graded';
    expect(other.nodes[id]!.cache).toBe(changed ? 'miss' : 'hit');
    if (!changed) expect(digests(other.nodes[id]!.outputs)).toEqual(digests(studio.nodes[id]!.outputs));
  }
  const sockets = digests(other.nodes.atlas!.outputs.filter(item => item.summary?.mesh)), first = digests(studio.nodes.atlas!.outputs.filter(item => item.summary?.mesh));
  for (const socket of ['Mesh 1', 'Mesh 2', 'Mesh 3']) expect(sockets[socket]).not.toBe(first[socket]);
}, 1_800_000);

test('a mesh without baked maps is refused by name, and no run is published', async () => {
  const graph = structuredClone(saved), before = await runs();
  graph.document.edges.find(edge => edge.targetNodeId === 'atlas' && edge.targetPortId === 'mesh_3')!.sourceNodeId = 'ledge-simplified';
  await expect(bake(graph)).rejects.toThrow(/Pack Atlas.*Mesh 3/s);
  expect(await runs()).toBe(before);
}, 600_000);
