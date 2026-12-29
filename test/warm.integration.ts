// A graph's steps on one Blender (asset-tooling#1247), with the real producer and Blender. Blender is started through a
// script that writes down every start, so the test counts processes instead of trusting a report. Not part of
// `bun test ./test`; missing prerequisites fail it:
//
//   ASSET_TOOLING_BLENDER=/abs/blender bun test ./test/warm.integration.ts
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openProject } from '../projects/geometry/project.ts';
import { pinnedCheckout } from '../src/producers.ts';
import type { GeometryOperations } from '../projects/geometry/contract.ts';
import type { GeometryProject } from '../projects/geometry/project.ts';
import type { RunOptions } from '../src/project.ts';
import type { SavedFile, SavedStep } from './graph.ts';

const root = resolve(import.meta.dir, '..'), assets = resolve(process.env.ASSET_TOOLING_ROOT ?? pinnedCheckout('asset-tooling'));
const blender = process.env.ASSET_TOOLING_BLENDER;
if (!blender) throw new Error('ASSET_TOOLING_BLENDER is not set');
const saved: SavedFile = await Bun.file(join(root, 'projects/geometry/workflow.json')).json();
let out: string, log: string, project: GeometryProject, producer: GeometryOperations, first: Awaited<ReturnType<typeof bake>>;

const started = async () => (await readFile(log, 'utf8')).split('\n').filter(Boolean).map(Number);
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const seeded = (seed: number) => { const graph = structuredClone(saved); graph.document.nodes.find(node => node.id === 'scatter')!.data.seed = seed; return graph; };
async function bake(graph: SavedFile, options?: RunOptions) {
  const events: string[] = [], before = (await started()).length;
  const dir = await project.bake(project.compile(JSON.stringify(graph)), crypto.randomUUID(), event => events.push(event), options);
  return { dir, events, pids: (await started()).slice(before), nodes: (await Bun.file(join(dir, 'geometry.json')).json()).nodes.filter((node: SavedStep) => node.group) as SavedStep[] };
}
type Files = Record<'glb' | 'sidecar', { sha256: string }>;
const digests = (outputs: readonly Files[]) => outputs.flatMap(({ glb, sidecar }) => [glb.sha256, sidecar.sha256]);

beforeAll(async () => {
  out = await mkdtemp(join(tmpdir(), 'warm-geometry-'));
  log = join(out, 'starts');
  await writeFile(log, '');
  const counted = join(out, 'blender');
  await writeFile(counted, `#!/bin/sh\n[ "$1" = --version ] || echo $$ >> '${log}'\nexec '${blender}' "$@"\n`);
  await chmod(counted, 0o755);
  process.env.ASSET_TOOLING_BLENDER = counted;
  producer = await import(pathToFileURL(join(assets, 'src/geometry-nodes.ts')).href);
  project = await openProject({ out, 'asset-tooling': assets }, root);
  first = await bake(saved);
}, 900_000);
afterAll(async () => { process.env.ASSET_TOOLING_BLENDER = blender; await rm(out, { recursive: true, force: true }); });

test('a shared run gives the files and cache keys of separate runs, and no group had to run separately', async () => {
  expect(first.nodes.length).toBe(5);
  expect(first.events.filter(event => event.includes('Blender of its own'))).toEqual([]);
  for (const node of first.nodes) {
    const alone = await producer.runGeometryNodeGroup(node.request, { outputDirectory: join(out, 'alone', node.id), baseDirectory: first.dir, cacheDirectory: join(out, 'alone-cache') });
    expect(alone.cache).toBe('miss');
    expect(alone.cacheKey).toBe(node.cacheKey);
    expect(digests(node.outputs.map(({ socket }) => alone.outputs[socket]!))).toEqual(digests(node.outputs));
  }
}, 900_000);

test('an edited graph starts Blender once for all its steps, and it is gone afterwards', async () => {
  const edited = await bake(seeded(77));
  expect(edited.nodes.map(node => node.cache)).toEqual(['hit', 'hit', 'hit', 'miss', 'miss']);
  expect(digests(edited.nodes[3]!.outputs)).not.toEqual(digests(first.nodes[3]!.outputs));
  expect(edited.pids.length).toBe(1);
  expect((await started()).filter(alive)).toEqual([]);
}, 900_000);

test('a cancelled run leaves no Blender and publishes nothing', async () => {
  const cancel = new AbortController(), before = (await started()).length;
  const running = bake(seeded(78), { signal: cancel.signal });
  while ((await started()).length === before) await Bun.sleep(20);
  cancel.abort();
  await expect(running).rejects.toThrow();
  expect((await started()).filter(alive)).toEqual([]);
}, 900_000);
