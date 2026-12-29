// Explicit acceptance of the limestone outcrop graph with the real producer and Blender: Bedded Rock → Simplify Mesh →
// Bake Rock Surface → Levels of Detail → Check Levels, and Collision Mesh, in one Studio run. Its files must be the ones
// Asset Tooling's kit build makes for outcrop-1 with the same steps, in a cache of its own. It needs the five rock scans
// (`git lfs pull` in asset-tooling, see its docs/geometry-nodes.md) and is not part of `bun test ./test`:
//
//   ASSET_TOOLING_BLENDER=/abs/blender bun test ./test/outcrop.integration.ts
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { openProject } from '../projects/geometry/project.ts';
import { pinnedCheckout } from '../src/producers.ts';
import type { GeometryProject } from '../projects/geometry/project.ts';
import type { SavedFile, SavedOutput, SavedStep } from './graph.ts';

const root = resolve(import.meta.dir, '..'), assets = resolve(process.env.ASSET_TOOLING_ROOT ?? pinnedCheckout('asset-tooling'));
const read = (path: string) => Bun.file(path).json();
const saved: SavedFile = await read(join(root, 'projects/geometry/limestone-outcrop.workflow.json'));
const node = (graph: SavedFile, id: string) => graph.document.nodes.find(item => item.id === id)!;
const STEPS = { rock: 'sculpt', simplified: 'simplify', baked: 'bake', levels: 'levels', checked: 'check', collision: 'collision' };
let out: string, project: GeometryProject, studio: Record<string, SavedStep>, kit: Record<string, { cache: string; outputs: Record<string, SavedOutput> }>;

async function bake(graph: SavedFile): Promise<Record<string, SavedStep>> {
  const dir = await project.bake(project.compile(JSON.stringify(graph)), crypto.randomUUID(), () => {});
  return Object.fromEntries((await read(join(dir, 'geometry.json'))).nodes.map((entry: SavedStep) => [entry.id, entry]));
}
const digests = (outputs: readonly SavedOutput[]) => Object.fromEntries(outputs.map(output => [output.socket, output.glb.sha256]));

beforeAll(async () => {
  out = await mkdtemp(join(tmpdir(), 'limestone-outcrop-'));
  project = await openProject({ out, 'asset-tooling': assets }, root);
  const { limestoneGraph, runLimestoneOutcrop } = await import(pathToFileURL(join(assets, 'src/limestone-outcrops.ts')).href);
  // One after the other: beside the Studio run the kit's steps would use its Blender, which stops when that run ends.
  studio = await bake(saved);
  ({ runs: kit } = await runLimestoneOutcrop('outcrop-1', { graph: await limestoneGraph(),
    directory: join(out, 'kit'), cacheDirectory: join(out, 'kit-cache'), levels: [0.48, 0.235, 0.115], distances: [60, 180, 300] }));
}, 1_800_000);
afterAll(() => rm(out, { recursive: true, force: true }));

test('one run sculpts, reduces, bakes, levels and checks the outcrop, byte for byte as the kit build does', () => {
  expect(Object.keys(studio).sort()).toEqual(Object.keys(STEPS).sort());
  for (const [id, step] of Object.entries(STEPS)) {
    expect(studio[id]!.cache).toBe('miss');
    expect(kit[step]!.cache).toBe('miss');
    expect(digests(studio[id]!.outputs)).toEqual(Object.fromEntries(Object.entries(kit[step]!.outputs).map(([socket, output]) => [socket, output.glb.sha256])));
  }
});

test('another seed is another rock from the first step on', async () => {
  const graph = structuredClone(saved);
  Object.assign(node(graph, 'rock').data, { seed: 7, detail: 0.08 });
  Object.assign(node(graph, 'baked').data, { texture_size: 128, samples: 1 });
  const other = await bake(graph);
  for (const id of Object.keys(STEPS)) for (const [socket, digest] of Object.entries(digests(other[id]!.outputs))) expect(digest).not.toBe(digests(studio[id]!.outputs)[socket]);
}, 900_000);

test('levels in the wrong order are refused and publish nothing', async () => {
  const runs = async () => existsSync(join(out, 'runs')) ? (await readdir(join(out, 'runs'))).length : 0;
  const before = await runs(), graph = structuredClone(saved);
  for (const edge of graph.document.edges) if (edge.targetNodeId === 'checked') edge.sourcePortId = { level_1: 'level_3', level_3: 'level_1' }[edge.sourcePortId] ?? edge.sourcePortId;
  await expect(bake(graph)).rejects.toThrow(/Check Levels: .*lod3/);
  expect(await runs()).toBe(before);
}, 900_000);
