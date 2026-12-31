// Real integration: the worker that runs Worldgen graphs in the public page, against the local adapter on the same graph. Run it
// explicitly; it is not part of `bun test ./test`:
//
//   bun run producers workflow-editor workflow-runner worldgen && bun test ./test/worldgen-page.integration.ts
//
// It needs wasm-pack and Rust's wasm32-unknown-unknown target. WORLDGEN_TEST_DIR names another Worldgen checkout than the pinned
// one. Missing prerequisites fail; nothing is skipped.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildPageWorker } from '../projects/worldgen/build-page-worker.ts';
import { openProject } from '../projects/worldgen/project.ts';
import { runInPage } from '../src/page-run.ts';
import { pinnedCheckout } from '../src/producers.ts';
import type { SavedFile } from './graph.ts';

const studio = resolve(import.meta.dir, '..');
const checkouts = {
  'workflow-editor': resolve(process.env.WORKFLOW_EDITOR_TEST_DIR ?? pinnedCheckout('workflow-editor')),
  'workflow-runner': resolve(process.env.WORKFLOW_RUNNER_TEST_DIR ?? pinnedCheckout('workflow-runner')),
  worldgen: resolve(process.env.WORLDGEN_TEST_DIR ?? pinnedCheckout('worldgen')),
};
const saved: SavedFile = JSON.parse(await readFile(join(studio, 'projects/worldgen/worldgen.workflow.json'), 'utf8'));
const minutes = 60_000;
const live = new AbortController().signal;
let out: string, worker: URL;

beforeAll(async () => {
  out = await mkdtemp(join(tmpdir(), 'procgen-worldgen-page-'));
  worker = pathToFileURL(join(out, 'page', await buildPageWorker(checkouts, join(out, 'page'))));
}, 10 * minutes);
afterAll(async () => { if (out) await rm(out, { recursive: true, force: true }); });

function graph(change: (data: Record<string, any>) => unknown) {
  const file = structuredClone(saved);
  change(Object.fromEntries(file.document.nodes.map(node => [node.id, node.data])));
  return JSON.stringify(file);
}

test('the page\'s run has the bytes of the local one, for a changed graph too', async () => {
  const project = await openProject({ out, ...checkouts }, studio);
  const pictures = new Set<string>();
  for (const seed of ['green hills', 'river bend']) {
    const text = graph(nodes => { nodes.seed.seed = seed; nodes.biomes.tundra.maxTemperature = -0.05; });
    const directory = await project.bake(await project.compile(text), crypto.randomUUID());
    const { assetOutputs, fileNames, viewer } = await runInPage(worker, text, () => {}, live);
    const links = assetOutputs!.flatMap(({ key, ...files }) => Object.values(files));
    expect(links.map(link => fileNames[link]).sort()).toEqual(['heightfield.png', 'manifest.json', 'minimap.png', 'request.json', 'routes.json']);
    for (const link of links) {
      const name = fileNames[link]!, bytes = Buffer.from(await (await fetch(link)).arrayBuffer());
      expect(bytes.equals(await readFile(join(directory, name))), `${name} of ${seed}`).toBe(true);
      if (name === 'minimap.png') pictures.add(new Bun.CryptoHasher('sha256').update(bytes).digest('hex'));
    }
    const page = await (await fetch(viewer)).text();
    expect(page).toContain(`<h1>${seed}</h1>`);
    expect(page).not.toContain('run-file:');
  }
  expect(pictures.size).toBe(2);
}, 5 * minutes);

test('a refused setting is named, and an unknown node never reaches Worldgen', async () => {
  await expect(runInPage(worker, graph(({ biomes }) => { biomes.forest.minMoisture = -0.5; }), () => {}, live)).rejects.toThrow('biomes.forest.minMoisture');
  const events: string[] = [];
  const unknown = JSON.stringify(saved).replaceAll('worldgen.biomes', 'worldgen.moons');
  await expect(runInPage(worker, unknown, event => events.push(event), live)).rejects.toThrow('worldgen.moons');
  expect(events).toEqual([]);
}, minutes);
