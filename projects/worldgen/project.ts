// Worldgen as a Studio project: source nodes fill a request, and World Plan runs Worldgen's worldgen-studio command for it.
import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { buildAuthor } from '../../src/author.ts';
import { loadWorkflowModule as load, openProducers } from '../../src/producers.ts';
import {
  textFlag, type CompletedRun, type Metrics, type Notify, type DirectProject, type RunOptions, type SavedReceipt, type StudioValues,
} from '../../src/project.ts';
import { outputs } from './catalog.ts';
import { createCompiler, maxDocumentBytes, runGraph, type WorldgenWorkflow } from './graph.ts';
import { readPlan, runWorldgen } from './producer.ts';
import { buildPlanViewer } from './viewer.ts';
import { countPosesOnMap, digest, type Manifest, type Routes } from './world.ts';

const producerNames = ['workflow-editor', 'workflow-runner', 'worldgen'] as const;
export const options = { 'workflow-editor': { type: 'string' }, 'workflow-runner': { type: 'string' }, worldgen: { type: 'string' } } as const;
const receiptName = 'workflow.receipt.json';
const receiptSchema = 'worldgen-workflow-run-v1';
const runFiles = [...outputs.map(output => output.path), 'request.json', 'manifest.json', 'explore.html', 'workflow.json', 'workflow.html'];
const runId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const save = (path: string, value: unknown) => Bun.write(path, JSON.stringify(value, null, 2) + '\n');
const readJson = async <Content>(path: string): Promise<Content> => JSON.parse(await readFile(path, 'utf8'));

function checkRunId(id: string) {
  if (!runId.test(id)) throw new Error('Invalid Worldgen run ID');
}

/** `runInPage` is the address of the worker that runs the graph in the page itself, from the page. Without it only the local Studio runs it. */
export function buildEditor(editor: string, runInPage?: string) {
  return buildAuthor({ editor, catalog: join(import.meta.dir, 'catalog.ts'), project: {
    title: 'Worldgen', catalogName: 'Worldgen', saveName: 'worldgen.workflow.json', graphLabel: 'Worldgen workflow graph',
    hostedHint: 'Set the seed, the biomes, the settlement rules and the area, then run the workflow.',
    offlineHint: 'Edit the settings and save the workflow for the local studio.',
    viewerAction: 'Inspect world',
    ...(runInPage ? { runInPage } : {}),
  } });
}

export async function openProject(values: StudioValues, studio: string): Promise<DirectProject<WorldgenWorkflow>> {
  const producers = await openProducers(values, studio, producerNames);
  const editor = producers.paths['workflow-editor'], worldgen = producers.paths.worldgen;
  const out = resolve(textFlag(values, 'out') ?? join(studio, 'artifacts/worldgen'));
  const [persistence, compiler, core, runtime, author] = await Promise.all([
    load(editor, 'persistence'), load(editor, 'compiler'), load(editor, 'core'), load(producers.paths['workflow-runner'], 'index'),
    buildEditor(editor),
  ]);

  async function bake(compiled: WorldgenWorkflow, id: string, notify: Notify = () => {}, { signal }: RunOptions = {}): Promise<string> {
    checkRunId(id);
    signal?.throwIfAborted();
    const stage = join(out, '.building-' + id), target = join(out, 'runs', id);
    await mkdir(join(out, 'runs'), { recursive: true });
    await mkdir(stage);
    try {
      const { world, run, result } = await runGraph(compiled, id, { runtime, notify, signal, async produce(request) {
        const requestPath = join(stage, 'request.json');
        await save(requestPath, request);
        const manifest = await runWorldgen(worldgen, requestPath, stage, signal);
        const source = producers.receipt.worldgen, { pinned } = source;
        if (source.used && !source.override && manifest.worldgen.commit !== pinned) throw new Error(`worldgen-studio was built from ${manifest.worldgen.commit}, not from the pinned ${pinned}`);
        await save(join(stage, 'manifest.json'), manifest);
        return readPlan(stage, request, manifest);
      } });
      await Bun.write(join(stage, 'explore.html'), buildPlanViewer(world));
      await save(join(stage, 'workflow.json'), compiled.file);
      await Bun.write(join(stage, 'workflow.html'), author(compiled.file));
      const files = await Promise.all(runFiles.map(async path => {
        const bytes = await readFile(join(stage, path));
        return { path, sha256: await digest(bytes), byteLength: bytes.length };
      }));
      await save(join(stage, receiptName), { schema: receiptSchema, producers: producers.receipt, evidence: runtime.createWorkflowRunEvidence(run, result), files });
      signal?.throwIfAborted();
      await rename(stage, target);
      return target;
    } finally { await rm(stage, { recursive: true, force: true }); }
  }

  async function completed(id: string): Promise<CompletedRun | undefined> {
    checkRunId(id);
    const root = join(out, 'runs', id);
    const receipt = Bun.file(join(root, receiptName));
    if (!await receipt.exists()) return undefined;
    const { schema, evidence, files }: SavedReceipt = await receipt.json();
    if (schema !== receiptSchema || evidence?.runId !== id || !Array.isArray(files) || !isDeepStrictEqual(files.map(file => file?.path), runFiles)) {
      throw new Error('Invalid Worldgen workflow receipt');
    }
    await Promise.all(files.map(async file => {
      const bytes = await readFile(join(root, file.path));
      if (bytes.length !== file.byteLength || await digest(bytes) !== file.sha256) throw new Error('Corrupt Worldgen run artifact: ' + file.path);
    }));
    const prefix = `/runs/${id}/`;
    return { status: 'succeeded', events: [], viewer: prefix + 'explore.html', receipt: prefix + receiptName,
      assetOutputs: [
        ...outputs.map(({ key, path }) => ({ key, archive: prefix + path })),
        { key: 'worldgen-studio', recipe: prefix + 'request.json', descriptor: prefix + 'manifest.json' },
      ] };
  }

  async function metrics(id: string): Promise<Metrics> {
    if (!await completed(id)) throw new Error('Unknown Worldgen run');
    const root = join(out, 'runs', id);
    const [manifest, routes] = await Promise.all([readJson<Manifest>(join(root, 'manifest.json')), readJson<Routes>(join(root, 'routes.json'))]);
    const { minMetres, maxMetres } = manifest.files.heightfield;
    const count = (kind: string) => routes.settlements.filter(settlement => settlement.kind === kind).length;
    return {
      'Lowest ground (m)': Number(minMetres.toFixed(1)),
      'Highest ground (m)': Number(maxMetres.toFixed(1)),
      Villages: count('village'), Hamlets: count('hamlet'), Farms: count('farm'),
      Roads: routes.ways.filter(way => way.kind === 'road').length,
      'River flight on the map': `${countPosesOnMap(routes, manifest.grid.bounds)} of ${routes.riverRoute.poses.length} frames`,
    };
  }

  return { out, workflow: join(import.meta.dir, 'worldgen.workflow.json'), maxDocumentBytes, supportsCancellation: true, author, compile: createCompiler({ persistence, compiler, core }), bake, completed, metrics };
}
