import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { ExecutableWorkflow } from '@moritzbrantner/workflow-runner';
import { createHash } from 'node:crypto';
import { buildAuthor } from '../../src/author.ts';
import { loadWorkflowModule as load, openProducers } from '../../src/producers.ts';
import { runFailure } from '../../src/workflow-modules.ts';
import { textFlag, type CompiledWorkflow, type CompletedRun, type Metrics, type Notify, type DirectProject, type StudioValues } from '../../src/project.ts';
import type { AssetOutput } from '../../src/asset-downloads.ts';
import { zipSync } from 'fflate';
import { designValue, houseRequest, houseSettings, nodeTemplates, upgradeDocument } from './catalog.ts';
import { buildHouseViewer } from './viewer.ts';
import { previewPlan, type HousePlan, type HouseRequest } from './plan.ts';

export const options = { 'asset-tooling': { type: 'string' }, 'workflow-editor': { type: 'string' }, 'workflow-runner': { type: 'string' } } as const;
export type OutpostWorkflow = CompiledWorkflow & { graph: ExecutableWorkflow };
/** What the planner answers for one request. */
type PlanResult = { plan: HousePlan };
/** The house node's output: what was asked, and the plan made for it. */
type PlanHandover = { request: HouseRequest; result: PlanResult };
type BuiltModel = PlanResult & {
  path: string; sha256: string; byteLength: number; triangles: number; materials: string[]; producerRevision: string | null; blenderVersion: string;
  executed: unknown; reused: unknown; preserved: unknown; seconds: number;
};
type ModelRecord = Omit<BuiltModel, 'path' | 'plan'>;
const maxDocumentBytes = 256 * 1024;
const save = (path: string, value: unknown) => Bun.write(path, JSON.stringify(value, null, 2) + '\n');
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

const templates = new Map(nodeTemplates.map(template => [template.kind, template]));
const terminals = new Set(['outpost.preview', 'outpost.model']);
const designNodes = nodeTemplates.filter(template => !terminals.has(template.kind) && template.kind !== 'outpost.house');

async function runProducer<Result>(assets: string, mode: 'plan' | 'model', request: unknown, workspace?: string): Promise<Result> {
  const script = ['bun', join(assets, 'scripts/build-outpost-house.ts'), mode];
  // The regional adapter also locks the producer workspace across local Studio and CLI processes.
  const args = workspace ? ['flock', join(workspace, '.build.lock'), ...script, '--out', workspace] : script;
  const child = Bun.spawn(args, { cwd: assets, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' });
  child.stdin.write(JSON.stringify(request));
  child.stdin.end();
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  if (code !== 0) throw new Error('Outpost ' + mode + ' failed: ' + stderr.trim());
  return JSON.parse(stdout);
}

export async function openProject(values: StudioValues, studio: string): Promise<DirectProject<OutpostWorkflow>> {
  const producers = await openProducers(values, studio);
  const editor = producers.paths['workflow-editor'], assets = producers.paths['asset-tooling'];
  const out = resolve(textFlag(values, 'out') ?? join(studio, 'artifacts/outpost'));
  const [persistence, compiler, core, runtime, author] = await Promise.all([
    load(editor, 'persistence'), load(editor, 'compiler'), load(editor, 'core'), load(producers.paths['workflow-runner'], 'index'),
    buildAuthor({ editor, catalog: join(import.meta.dir, 'catalog.ts'), project: {
      title: 'Outpost house workflow', catalogName: 'Outpost', saveName: 'outpost.workflow.json', graphLabel: 'Outpost workflow graph',
      hostedHint: 'Connect the design choices to the house and run the workflow.',
      offlineHint: 'Edit the house plan and save the workflow for the local studio.',
      viewerAction: 'Inspect house', offlineAction: 'Download house project',
    } }),
  ]);
  function compile(text: string): OutpostWorkflow {
    if (Buffer.byteLength(text) > maxDocumentBytes) throw new Error('Workflow exceeds 256 KiB');
    const file = persistence.parseWorkflowEditorDocumentFile(text);
    const document = upgradeDocument(persistence.restoreWorkflowEditorDocumentFile(file).document);
    const nodes = new Map(document.nodes.map(node => [node.id, node]));
    if (nodes.size !== document.nodes.length) throw new Error('Duplicate node ID');
    const houses = document.nodes.filter(node => node.kind === 'outpost.house');
    const ends = document.nodes.filter(node => node.kind !== undefined && terminals.has(node.kind));
    const [end] = ends;
    if (houses.length !== 1 || ends.length !== 1 || !end) throw new Error('Connect one house to one model or plan output');
    for (const node of nodes.values()) {
      const { kind = '' } = node, template = templates.get(kind);
      if (!template || node.workflowRef || node.composition) throw new Error('Unsupported Outpost node: ' + node.kind);
      for (const side of ['inputs', 'outputs'] as const) {
        if (!isDeepStrictEqual(node[side] ?? [], template[side])) throw new Error('Invalid ports on ' + node.label);
      }
      if (kind === 'outpost.house') houseSettings(node.data);
      else if (!terminals.has(kind)) designValue(kind, node.data);
      else if (!isDeepStrictEqual(node.data, {})) throw new Error('The output has no settings');
    }
    const connected = new Set<string>();
    for (const edge of document.edges) {
      const source = nodes.get(edge.sourceNodeId), target = nodes.get(edge.targetNodeId);
      if (!source?.outputs?.some(port => port.id === edge.sourcePortId) || !target?.inputs?.some(port => port.id === edge.targetPortId)) {
        throw new Error('Connection has an unknown endpoint');
      }
      const input = JSON.stringify([target.id, edge.targetPortId]);
      if (connected.has(input)) throw new Error('Input already connected: ' + target.label + ' / ' + edge.targetPortId);
      connected.add(input);
    }
    if (!connected.has(JSON.stringify([end.id, 'plan']))) throw new Error('Connect the house to the output');
    const incompatible = core.analyzeWorkflowEditorPortTypes(document).find(item => item.type === 'incompatible-port-type');
    if (incompatible) throw new Error('Incompatible workflow connection');
    return { file: { ...file, document }, graph: compiler.compileWorkflowEditorDocument(document) };
  }
  async function bake({ file, graph }: OutpostWorkflow, id: string, notify: Notify = () => {}): Promise<string> {
    const stage = join(out, '.building-' + id), target = join(out, 'runs', id);
    await mkdir(join(out, 'runs'), { recursive: true });
    await mkdir(stage);
    try {
      const runner = runtime.createWorkflowRunner();
      let model: ModelRecord | undefined;
      for (const design of designNodes) {
        const { kind, outputs: [port] } = design;
        if (!port) throw new Error(`The design node ${design.label} has no output`);
        runner.registerExecutor(kind, async ({ node }) => ({ outputs: { [port.id]: designValue(kind, node.data) } }));
      }
      runner.registerExecutor('outpost.house', async ({ node, inputs }) => {
        const request = houseRequest(node.data, inputs);
        notify('Plan the house with Asset Tooling');
        const { plans } = await runProducer<{ plans: PlanResult[] }>(assets, 'plan', { requests: [request] });
        const [planned] = Array.isArray(plans) && plans.length === 1 ? plans : [];
        if (!planned?.plan) throw new Error('Invalid Outpost planner response');
        await save(join(stage, 'recipe.json'), request);
        await save(join(stage, 'plan.json'), planned);
        return { outputs: { plan: { kind: 'outpost.request', request, result: planned } } };
      });
      runner.registerExecutor('outpost.preview', async ({ inputs }) => {
        const { request, result } = inputs.plan as PlanHandover;
        notify('Draw the floor plan');
        await Bun.write(join(stage, 'explore.html'), previewPlan(result.plan, request));
        return { outputs: {} };
      });
      runner.registerExecutor('outpost.model', async ({ inputs }) => {
        const { request, result } = inputs.plan as PlanHandover;
        notify('Assemble the Outpost modules with Asset Tooling');
        const workspace = join(out, '.asset-workspaces', 'outpost-house');
        await mkdir(workspace, { recursive: true });
        const built = await runProducer<BuiltModel>(assets, 'model', request, workspace);
        if (!isDeepStrictEqual(built.plan, result.plan)) throw new Error('The model was built from a different floor plan');
        const glb = await readFile(built.path);
        if (glb.length !== built.byteLength || hash(glb) !== built.sha256) throw new Error('House model differs from producer output');
        await Bun.write(join(stage, 'house.glb'), glb);
        model = { sha256: built.sha256, byteLength: glb.length, triangles: built.triangles, materials: built.materials,
          producerRevision: built.producerRevision, blenderVersion: built.blenderVersion,
          executed: built.executed, reused: built.reused, preserved: built.preserved, seconds: built.seconds };
        notify('Build the 3D inspector');
        await Bun.write(join(stage, 'explore.html'), await buildHouseViewer({ glb, plan: result.plan, planHtml: previewPlan(result.plan, request, { embedded: true }), request }));
        return { outputs: {} };
      });
      const request = { runId: id, workflow: graph, input: {} };
      const result = await runner.dispatch(request);
      if (result.status !== 'succeeded') throw runFailure(result, 'Workflow failed');
      await save(join(stage, 'workflow.json'), file);
      await Bun.write(join(stage, 'workflow.html'), author(file));
      await save(join(stage, 'workflow.receipt.json'), { producers: producers.receipt, evidence: runtime.createWorkflowRunEvidence(request, result),
        workflowSha256: hash(await readFile(join(stage, 'workflow.json'))), planSha256: hash(await readFile(join(stage, 'plan.json'))),
        recipeSha256: hash(await readFile(join(stage, 'recipe.json'))), ...(model ? { model } : {}) });
      if (model) {
        const names = ['house.glb', 'recipe.json', 'plan.json', 'explore.html', 'workflow.json', 'workflow.html', 'workflow.receipt.json'];
        const files = await Promise.all(names.map(async (name): Promise<[string, Uint8Array]> => [name, await readFile(join(stage, name))]));
        await Bun.write(join(stage, 'house-project.zip'), zipSync(Object.fromEntries(files), { level: 4 }));
      }
      await rename(stage, target);
      return target;
    } finally { await rm(stage, { recursive: true, force: true }); }
  }
  async function completed(id: string): Promise<CompletedRun | undefined> {
    const receipt = Bun.file(join(out, 'runs', id, 'workflow.receipt.json'));
    if (!await receipt.exists()) return undefined;
    const prefix = `/runs/${id}/`;
    const { model }: { model?: ModelRecord } = await receipt.json();
    const assetOutputs: AssetOutput[] = [{ key: 'outpost-plan', archive: prefix + 'plan.json', recipe: prefix + 'recipe.json' }];
    if (model) assetOutputs.unshift({ key: 'outpost-house', archive: prefix + 'house.glb', recipe: prefix + 'recipe.json' });
    return { status: 'succeeded', events: [], viewer: prefix + 'explore.html', receipt: prefix + 'workflow.receipt.json',
      ...(model ? { offline: prefix + 'house-project.zip' } : {}), assetOutputs };
  }
  async function metrics(id: string): Promise<Metrics> {
    const root = join(out, 'runs', id);
    const { model }: { model?: ModelRecord } = await Bun.file(join(root, 'workflow.receipt.json')).json();
    const { plan }: PlanResult = await Bun.file(join(root, 'plan.json')).json();
    // A recessed entry records its enclosed outline; a flush plan is the full rectangle.
    const outline = plan.footprint.enclosedOutline;
    const area = outline ? Math.abs(outline.reduce((sum, [x, z], i) => {
      const [nx, nz] = outline[(i + 1) % outline.length] ?? [x, z];
      return sum + x * nz - nx * z;
    }, 0)) / 2 : plan.footprint.width * plan.footprint.depth;
    return {
      'Footprint (m)': `${plan.footprint.width} × ${plan.footprint.depth}`,
      'Enclosed area (m²)': Math.round(area * 100) / 100,
      Modules: plan.items.length,
      ...(model ? { Triangles: model.triangles, Materials: model.materials.length,
        'Model size (MB)': Math.round(model.byteLength / 1e4) / 100 } : {}),
    };
  }
  return { out, workflow: join(import.meta.dir, 'workflow.json'), maxDocumentBytes, author, compile, bake, completed, metrics,
    offline: id => join(out, 'runs', id, 'house-project.zip'), offlineFilename: 'outpost-house-project.zip' };
}
