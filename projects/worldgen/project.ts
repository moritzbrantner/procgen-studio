// Worldgen as a Studio project: source nodes fill a request, and World Plan runs Worldgen's worldgen-studio command for it.
import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { ExecutableWorkflow } from '@moritzbrantner/workflow-runner';
import { buildAuthor } from '../../src/author.ts';
import { loadWorkflowModule as load, openProducers, runFailure } from '../../src/producers.ts';
import {
  textFlag, type CompiledWorkflow, type CompletedRun, type Metrics, type Notify, type DirectProject, type RunOptions, type SavedReceipt, type StudioValues,
  type WorkflowNode,
} from '../../src/project.ts';
import { nodeTemplates, outputs, plan, sources, type Entry } from './catalog.ts';
import { countPosesOnMap, digest, readPlan, runWorldgen, type Manifest, type Routes, type World, type WorldRequest } from './producer.ts';
import { buildPlanViewer } from './viewer.ts';

const producerNames = ['workflow-editor', 'workflow-runner', 'worldgen'] as const;
export const options = { 'workflow-editor': { type: 'string' }, 'workflow-runner': { type: 'string' }, worldgen: { type: 'string' } } as const;
/** `fields` holds the part of the request that each node fills, by the node's kind. */
export type WorldgenWorkflow = CompiledWorkflow & { graph: ExecutableWorkflow; fields: Record<string, Record<string, unknown>> };
const maxDocumentBytes = 256 * 1024;
const receiptName = 'workflow.receipt.json';
const receiptSchema = 'worldgen-workflow-run-v1';
const runFiles = [...outputs.map(output => output.path), 'request.json', 'manifest.json', 'explore.html', 'workflow.json', 'workflow.html'];
const runId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const save = (path: string, value: unknown) => Bun.write(path, JSON.stringify(value, null, 2) + '\n');
const readJson = async <Content>(path: string): Promise<Content> => JSON.parse(await readFile(path, 'utf8'));
const templates = new Map(nodeTemplates.map(template => [template.kind, template]));

function checkRunId(id: string) {
  if (!runId.test(id)) throw new Error('Invalid Worldgen run ID');
}

export function buildEditor(editor: string) {
  return buildAuthor({ editor, catalog: join(import.meta.dir, 'catalog.ts'), project: {
    title: 'Worldgen', catalogName: 'Worldgen', saveName: 'worldgen.workflow.json', graphLabel: 'Worldgen workflow graph',
    hostedHint: 'Set the seed, the biomes, the settlement rules and the area, then run the workflow.',
    offlineHint: 'Edit the settings and save the workflow for the local studio.',
    viewerAction: 'Inspect world',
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

  function compile(text: string): WorldgenWorkflow {
    if (Buffer.byteLength(text) > maxDocumentBytes) throw new Error('Workflow exceeds 256 KiB');
    const file = persistence.parseWorkflowEditorDocumentFile(text);
    const { document } = persistence.restoreWorkflowEditorDocumentFile(file);
    if (document.triggers?.length) throw new Error('Worldgen workflows run on demand');
    if (new Set(document.nodes.map(node => node.id)).size !== document.nodes.length) throw new Error('Duplicate Worldgen node ID');
    for (const node of document.nodes) {
      const template = templates.get(node.kind ?? '');
      if (!template || node.workflowRef || node.composition || node.templateRef) throw new Error('Unsupported Worldgen node: ' + node.kind);
      for (const side of ['inputs', 'outputs'] as const) {
        if (!isDeepStrictEqual(node[side] ?? [], template[side])) throw new Error('Invalid ports on ' + node.label);
      }
    }
    const one = ({ template }: Entry): WorkflowNode => {
      const found = document.nodes.filter(node => node.kind === template.kind), [node] = found;
      if (found.length !== 1 || !node) throw new Error(`Use one ${template.label} node`);
      return node;
    };
    const world = one(plan);
    const fields = Object.fromEntries([...sources, plan].map(entry => [entry.template.kind, entry.request(one(entry).data)]));
    const edge = (source: string, target: string, port: string | undefined) => JSON.stringify([source, port, target, port]);
    const expected = sources.map(source => edge(one(source).id, world.id, source.template.outputs[0]?.id)).sort();
    const actual = document.edges.map(item => JSON.stringify([item.sourceNodeId, item.sourcePortId, item.targetNodeId, item.targetPortId])).sort();
    if (!isDeepStrictEqual(actual, expected)) throw new Error(`Connect ${new Intl.ListFormat('en-GB').format(sources.map(source => source.template.label))} to World Plan, once each`);
    if (core.analyzeWorkflowEditorPortTypes(document).some(item => item.type === 'incompatible-port-type')) throw new Error('Incompatible Worldgen connection');
    return { file: { ...file, document }, graph: compiler.compileWorkflowEditorDocument(document), fields };
  }

  async function bake({ file, graph, fields }: WorldgenWorkflow, id: string, notify: Notify = () => {}, { signal }: RunOptions = {}): Promise<string> {
    checkRunId(id);
    signal?.throwIfAborted();
    const stage = join(out, '.building-' + id), target = join(out, 'runs', id);
    await mkdir(join(out, 'runs'), { recursive: true });
    await mkdir(stage);
    try {
      const runner = runtime.createWorkflowRunner();
      let world: World | undefined;
      for (const { template: { kind, outputs: [port] } } of sources) {
        if (!port) throw new Error(`${kind} has no output`);
        runner.registerExecutor(kind, async () => ({ outputs: { [port.id]: { kind: 'worldgen.' + port.id, fields: fields[kind] } } }));
      }
      runner.registerExecutor(plan.template.kind, async ({ inputs }) => {
        const request = Object.assign({ version: 1 }, ...Object.values(inputs).map(input => (input as { fields: Record<string, unknown> }).fields), fields[plan.template.kind]) as WorldRequest;
        const requestPath = join(stage, 'request.json');
        await save(requestPath, request);
        notify(`Generate ${JSON.stringify(request.seed)} with worldgen-studio`);
        const manifest = await runWorldgen(worldgen, requestPath, stage, signal);
        const source = producers.receipt.worldgen, { pinned } = source;
        if (source.used && !source.override && manifest.worldgen.commit !== pinned) throw new Error(`worldgen-studio was built from ${manifest.worldgen.commit}, not from the pinned ${pinned}`);
        world = await readPlan(stage, request, manifest);
        await save(join(stage, 'manifest.json'), manifest);
        const { width, height, spacing } = manifest.grid;
        notify(`${width} × ${height} pixels at ${spacing} m, ${world.routes.settlements.length} settlements, ${world.routes.ways.length} ways`);
        return { outputs: Object.fromEntries(outputs.map(({ key }) => [key, { kind: 'worldgen.' + key, ...manifest.files[key] }])) };
      });
      const run = { runId: id, workflow: graph, input: {} };
      const result = await runner.dispatch({ ...run, ...(signal ? { signal } : {}) });
      signal?.throwIfAborted();
      if (result.status !== 'succeeded') throw runFailure(result, 'Worldgen workflow failed');
      if (!world) throw new Error('The Worldgen workflow finished without a world');
      await Bun.write(join(stage, 'explore.html'), buildPlanViewer(world));
      await save(join(stage, 'workflow.json'), file);
      await Bun.write(join(stage, 'workflow.html'), author(file));
      const files = await Promise.all(runFiles.map(async path => {
        const bytes = await readFile(join(stage, path));
        return { path, sha256: digest(bytes), byteLength: bytes.length };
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
      if (bytes.length !== file.byteLength || digest(bytes) !== file.sha256) throw new Error('Corrupt Worldgen run artifact: ' + file.path);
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

  return { out, workflow: join(import.meta.dir, 'worldgen.workflow.json'), maxDocumentBytes, supportsCancellation: true, author, compile, bake, completed, metrics };
}
