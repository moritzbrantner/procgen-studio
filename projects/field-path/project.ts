import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { ExecutableWorkflow } from '@moritzbrantner/workflow-runner';
import { createHash } from 'node:crypto';
import { buildAuthor } from '../../src/author.ts';
import { loadWorkflowModule as load, openProducers } from '../../src/producers.ts';
import { runFailure } from '../../src/workflow-modules.ts';
import {
  textFlag, type CompiledWorkflow, type CompletedRun, type Metrics, type Notify, type DirectProject, type RunOptions, type SavedReceipt, type StudioValues,
  type WorkflowNode,
} from '../../src/project.ts';
import { familySettings, layoutSettings, nodeTemplates, type LayoutSettings } from './catalog.ts';
import { loadProducer, type Evaluation, type FieldPathProducer, type TileFamily } from './producer.ts';
import { buildLayoutViewer, type Layout } from './viewer.ts';
import { kernelIdentity, kernelRequest, runKernel, type KernelRequest, type Solution, type SolverStats } from './wfc.ts';

export const options = {
  'asset-tooling': { type: 'string' }, 'wfc-kernel': { type: 'string' }, 'workflow-editor': { type: 'string' }, 'workflow-runner': { type: 'string' },
} as const;
export type FieldPathWorkflow = CompiledWorkflow & { graph: ExecutableWorkflow; settings: { family: { variant: string }; layout: LayoutSettings } };
/** What the tile node and the layout node hand on. */
type Tiles = Omit<TileFamily, 'executed' | 'reused'>;
type LayoutHandover = { width: number; height: number; grid: string[][]; stats: SolverStats };
const maxDocumentBytes = 256 * 1024;
const receiptName = 'workflow.receipt.json';
const receiptSchema = 'field-path-workflow-run-v1';
const layoutSchema = 'procgen-studio.field-path-layout.v1';
const runFiles = ['layout.png', 'layout.json', 'kernel-request.json', 'kernel-response.json', 'explore.html', 'workflow.json', 'workflow.html'];
const runId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const save = (path: string, value: unknown) => Bun.write(path, JSON.stringify(value, null, 2) + '\n');
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const templates = new Map(nodeTemplates.map(template => [template.kind, template]));
const codes = (grid: string[][]) => grid.map(row => row.map(id => id.slice('path.'.length)));

function checkRunId(id: string) {
  if (!runId.test(id)) throw new Error('Invalid field-path run ID');
}

export function buildEditor(editor: string) {
  return buildAuthor({ editor, catalog: join(import.meta.dir, 'catalog.ts'), project: {
    title: 'Field-path layout', catalogName: 'Field path', saveName: 'field-path.workflow.json', graphLabel: 'Field-path workflow graph',
    hostedHint: 'Set the grid, seed and pins on Collapse a tile layout, then run the workflow.',
    offlineHint: 'Edit the layout settings and save the workflow for the local studio.',
    viewerAction: 'Inspect layout',
  } });
}

export async function openProject(values: StudioValues, studio: string): Promise<DirectProject<FieldPathWorkflow>> {
  const workspace = resolve(studio, '..');
  const producers = await openProducers(values, studio);
  const editor = producers.paths['workflow-editor'], assets = producers.paths['asset-tooling'];
  const kernel = resolve(textFlag(values, 'wfc-kernel') ?? join(workspace, 'rust-kernels/target/release/wfc-simple-tiled'));
  const out = resolve(textFlag(values, 'out') ?? join(studio, 'artifacts/field-path'));
  const store = join(out, '.asset-workspaces', 'field-path');
  const [persistence, compiler, core, runtime, author] = await Promise.all([
    load(editor, 'persistence'), load(editor, 'compiler'), load(editor, 'core'), load(producers.paths['workflow-runner'], 'index'),
    buildEditor(editor),
  ]);
  let producer: Promise<FieldPathProducer> | undefined;
  const openProducer = () => (producer ??= loadProducer(assets).catch((error: unknown) => { producer = undefined; throw error; }));

  function compile(text: string): FieldPathWorkflow {
    if (Buffer.byteLength(text) > maxDocumentBytes) throw new Error('Workflow exceeds 256 KiB');
    const file = persistence.parseWorkflowEditorDocumentFile(text);
    const { document } = persistence.restoreWorkflowEditorDocumentFile(file);
    if (document.triggers?.length) throw new Error('Field-path workflows run on demand');
    const nodes = new Map(document.nodes.map(node => [node.id, node]));
    if (nodes.size !== document.nodes.length) throw new Error('Duplicate field-path node ID');
    const one = (kind: string): WorkflowNode => {
      const found = document.nodes.filter(node => node.kind === kind), [node] = found;
      if (found.length !== 1 || !node) throw new Error(`Use one ${templates.get(kind)?.label} node`);
      return node;
    };
    const family = one('field-path.family'), layout = one('field-path.wfc'), compose = one('field-path.compose');
    for (const node of document.nodes) {
      const template = templates.get(node.kind ?? '');
      if (!template || node.workflowRef || node.composition || node.templateRef) throw new Error('Unsupported field-path node: ' + node.kind);
      for (const side of ['inputs', 'outputs'] as const) {
        if (!isDeepStrictEqual(node[side] ?? [], template[side])) throw new Error('Invalid ports on ' + node.label);
      }
    }
    if (!isDeepStrictEqual(compose.data ?? {}, {})) throw new Error('Compose the layout image has no settings');
    const settings = { family: familySettings(family.data), layout: layoutSettings(layout.data) };
    const expected = ([[family, 'tiles', layout, 'tiles'], [family, 'tiles', compose, 'tiles'], [layout, 'layout', compose, 'layout']] as const)
      .map(([source, sourcePort, target, targetPort]) => JSON.stringify([source.id, sourcePort, target.id, targetPort])).sort();
    const actual = document.edges.map(edge => JSON.stringify([edge.sourceNodeId, edge.sourcePortId, edge.targetNodeId, edge.targetPortId])).sort();
    if (!isDeepStrictEqual(actual, expected)) {
      throw new Error('Connect the tiles to Collapse a tile layout and to Compose the layout image, and the layout to Compose the layout image, once each');
    }
    if (core.analyzeWorkflowEditorPortTypes(document).some(item => item.type === 'incompatible-port-type')) {
      throw new Error('Incompatible field-path connection');
    }
    return { file: { ...file, document }, graph: compiler.compileWorkflowEditorDocument(document), settings };
  }

  async function bake({ file, graph, settings }: FieldPathWorkflow, id: string, notify: Notify = () => {}, { signal }: RunOptions = {}): Promise<string> {
    checkRunId(id);
    signal?.throwIfAborted();
    const [identity, fieldPath] = await Promise.all([kernelIdentity(kernel), openProducer()]);
    const stage = join(out, '.building-' + id), target = join(out, 'runs', id);
    await Promise.all([mkdir(join(out, 'runs'), { recursive: true }), mkdir(store, { recursive: true })]);
    await mkdir(stage);
    try {
      const runner = runtime.createWorkflowRunner();
      let solved: (Solution & { request: KernelRequest; evaluation: Evaluation }) | undefined;
      let composed: { tiles: Tiles; image: Awaited<ReturnType<FieldPathProducer['compose']>> } | undefined;
      runner.registerExecutor('field-path.family', async () => {
        notify('Build the field-path tiles with Asset Tooling');
        const tiles = await fieldPath.family(store, settings.family.variant, signal);
        notify(`Field-path tiles: ${tiles.executed} built, ${tiles.reused} reused`);
        return { outputs: { tiles: { kind: 'field-path.family', variant: tiles.variant, appearance: tiles.appearance, size: tiles.size, pieces: tiles.pieces } } };
      });
      runner.registerExecutor('field-path.wfc', async ({ inputs }) => {
        const { pieces: refs } = inputs.tiles as Tiles;
        const pieces = refs.map(piece => ({ ...piece, connection: fieldPath.readConnection(piece.ref) }));
        const request = kernelRequest(settings.layout, pieces, fieldPath.canConnect);
        await save(join(stage, 'kernel-request.json'), request);
        notify(`Solve a ${request.width} × ${request.height} layout with wfc-simple-tiled (seed ${request.seed})`);
        const { response, grid } = await runKernel(identity.binary, request, { signal });
        await save(join(stage, 'kernel-response.json'), response);
        // The producer's reference evaluator checks the kernel's grid before anything is composed.
        const evaluation = fieldPath.evaluate(codes(grid));
        if (evaluation.mismatches.length || evaluation.openEdges.length) {
          throw new Error(`The solved grid fails Asset Tooling's evaluator: ${evaluation.mismatches.length} mismatches, ${evaluation.openEdges.length} open edges`);
        }
        notify(`Solved in ${response.stats.attempts} attempt(s), ${response.stats.propagationSteps} propagation steps`);
        solved = { request, response, grid, evaluation };
        return { outputs: { layout: { kind: 'field-path.layout', width: request.width, height: request.height, grid, stats: response.stats } } };
      });
      runner.registerExecutor('field-path.compose', async ({ inputs }) => {
        const tiles = inputs.tiles as Tiles, layout = inputs.layout as LayoutHandover;
        notify('Compose the layout with recipe.field-path.composition@1');
        const image = await fieldPath.compose(store, tiles.variant, codes(layout.grid), signal);
        if (image.width !== layout.width * tiles.size || image.height !== layout.height * tiles.size) {
          throw new Error(`The composed image is ${image.width} × ${image.height} px, not ${layout.width * tiles.size} × ${layout.height * tiles.size}`);
        }
        await Bun.write(join(stage, 'layout.png'), image.png);
        composed = { tiles, image };
        return { outputs: {} };
      });
      const request = { runId: id, workflow: graph, input: {} };
      const result = await runner.dispatch({ ...request, ...(signal ? { signal } : {}) });
      signal?.throwIfAborted();
      if (result.status !== 'succeeded') throw runFailure(result, 'Field-path workflow failed');
      if (!solved || !composed) throw new Error('The field-path workflow finished without a layout');
      const { tiles, image } = composed;
      const layout = {
        schema: layoutSchema, variant: tiles.variant, appearance: tiles.appearance, size: tiles.size,
        width: solved.request.width, height: solved.request.height, boundary: 'closed',
        seed: solved.request.seed, pins: settings.layout.pins, weights: settings.layout.weights,
        limits: solved.request.limits, grid: solved.grid, stats: solved.response.stats, evaluation: solved.evaluation,
        kernel: { ...identity, requestSha256: digest(await readFile(join(stage, 'kernel-request.json'))) },
        producer: { ...fieldPath.identity, composition: { operation: image.operation, status: image.status, output: image.ref } },
        image: { path: 'layout.png', width: image.width, height: image.height },
      };
      await save(join(stage, 'layout.json'), layout);
      notify('Build the layout inspector');
      await Bun.write(join(stage, 'explore.html'), buildLayoutViewer({ png: image.png, layout }));
      await save(join(stage, 'workflow.json'), file);
      await Bun.write(join(stage, 'workflow.html'), author(file));
      const files = await Promise.all(runFiles.map(async path => {
        const bytes = await readFile(join(stage, path));
        return { path, sha256: digest(bytes), byteLength: bytes.length };
      }));
      await save(join(stage, receiptName), { schema: receiptSchema, producers: producers.receipt, evidence: runtime.createWorkflowRunEvidence(request, result), files });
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
      throw new Error('Invalid field-path workflow receipt');
    }
    await Promise.all(files.map(async file => {
      const bytes = await readFile(join(root, file.path));
      if (bytes.length !== file.byteLength || digest(bytes) !== file.sha256) throw new Error('Corrupt field-path run artifact: ' + file.path);
    }));
    const prefix = `/runs/${id}/`;
    return { status: 'succeeded', events: [], viewer: prefix + 'explore.html', receipt: prefix + receiptName,
      assetOutputs: [{ key: 'field-path-layout', archive: prefix + 'layout.png', recipe: prefix + 'layout.json' }] };
  }

  async function metrics(id: string): Promise<Metrics> {
    if (!await completed(id)) throw new Error('Unknown field-path run');
    const layout: Layout = await Bun.file(join(out, 'runs', id, 'layout.json')).json();
    const cells = layout.grid.flat();
    return {
      Grid: `${layout.width} × ${layout.height}`,
      'Path cells': cells.filter(cell => cell !== 'path.0000').length,
      Connections: layout.evaluation.connections,
      'Distinct pieces': new Set(cells).size,
      Attempts: layout.stats.attempts,
      'Propagation steps': layout.stats.propagationSteps,
    };
  }

  return { out, workflow: join(import.meta.dir, 'workflow.json'), maxDocumentBytes, supportsCancellation: true, author, compile, bake, completed, metrics };
}
