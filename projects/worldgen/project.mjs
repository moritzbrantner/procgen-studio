// Worldgen as a Studio project: source nodes fill a request, and World Plan runs Worldgen's worldgen-studio command for it.
import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { buildAuthor } from '../../src/author.mjs';
import { openProducers } from '../../src/producers.mjs';
import { nodeTemplates, outputs, plan, sources } from './catalog.mjs';
import { countPosesOnMap, digest, readPlan, runWorldgen } from './producer.mjs';
import { buildPlanViewer } from './viewer.mjs';

const producerNames = ['workflow-editor', 'workflow-runner', 'worldgen'];
export const options = Object.fromEntries(producerNames.map(name => [name, { type: 'string' }]));
const maxDocumentBytes = 256 * 1024;
const receiptName = 'workflow.receipt.json';
const receiptSchema = 'worldgen-workflow-run-v1';
const runFiles = [...outputs.map(output => output.path), 'request.json', 'manifest.json', 'explore.html', 'workflow.json', 'workflow.html'];
const runId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const save = (path, value) => Bun.write(path, JSON.stringify(value, null, 2) + '\n');
const readJson = async path => JSON.parse(await readFile(path, 'utf8'));
const load = (root, name) => import(pathToFileURL(join(root, 'dist', name + '.js')).href);
const templates = new Map(nodeTemplates.map(template => [template.kind, template]));

function checkRunId(id) {
  if (!runId.test(id)) throw new Error('Invalid Worldgen run ID');
}

export async function openProject(values, studio) {
  const producers = await openProducers(values, studio, producerNames);
  const editor = producers.paths['workflow-editor'], worldgen = producers.paths.worldgen;
  const out = resolve(values.out ?? join(studio, 'artifacts/worldgen'));
  const [persistence, compiler, core, runtime, author] = await Promise.all([
    load(editor, 'persistence'), load(editor, 'compiler'), load(editor, 'core'), load(producers.paths['workflow-runner'], 'index'),
    buildAuthor({ editor, catalog: join(import.meta.dir, 'catalog.mjs'), project: {
      title: 'Worldgen', catalogName: 'Worldgen', saveName: 'worldgen.workflow.json', graphLabel: 'Worldgen workflow graph',
      hostedHint: 'Set the seed, the biomes, the settlement rules and the area, then run the workflow.',
      offlineHint: 'Edit the settings and save the workflow for the local studio.',
      viewerAction: 'Inspect world',
    } }),
  ]);

  function compile(text) {
    if (Buffer.byteLength(text) > maxDocumentBytes) throw new Error('Workflow exceeds 256 KiB');
    const file = persistence.parseWorkflowEditorDocumentFile(text);
    const { document } = persistence.restoreWorkflowEditorDocumentFile(file);
    if (document.triggers?.length) throw new Error('Worldgen workflows run on demand');
    if (new Set(document.nodes.map(node => node.id)).size !== document.nodes.length) throw new Error('Duplicate Worldgen node ID');
    for (const node of document.nodes) {
      const template = templates.get(node.kind);
      if (!template || node.workflowRef || node.composition || node.templateRef) throw new Error('Unsupported Worldgen node: ' + node.kind);
      for (const side of ['inputs', 'outputs']) {
        if (!isDeepStrictEqual(node[side] ?? [], template[side])) throw new Error('Invalid ports on ' + node.label);
      }
    }
    const one = ({ template }) => {
      const found = document.nodes.filter(node => node.kind === template.kind);
      if (found.length !== 1) throw new Error(`Use one ${template.label} node`);
      return found[0];
    };
    const world = one(plan);
    const fields = Object.fromEntries([...sources, plan].map(entry => [entry.template.kind, entry.request(one(entry).data)]));
    const edge = (source, target, port) => JSON.stringify([source, port, target, port]);
    const expected = sources.map(source => edge(one(source).id, world.id, source.template.outputs[0].id)).sort();
    const actual = document.edges.map(item => JSON.stringify([item.sourceNodeId, item.sourcePortId, item.targetNodeId, item.targetPortId])).sort();
    if (!isDeepStrictEqual(actual, expected)) throw new Error(`Connect ${new Intl.ListFormat('en-GB').format(sources.map(source => source.template.label))} to World Plan, once each`);
    if (core.analyzeWorkflowEditorPortTypes(document).some(item => item.type === 'incompatible-port-type')) throw new Error('Incompatible Worldgen connection');
    return { file: { ...file, document }, graph: compiler.compileWorkflowEditorDocument(document), fields };
  }

  async function bake({ file, graph, fields }, id, notify = () => {}, { signal } = {}) {
    checkRunId(id);
    signal?.throwIfAborted();
    const stage = join(out, '.building-' + id), target = join(out, 'runs', id);
    await mkdir(join(out, 'runs'), { recursive: true });
    await mkdir(stage);
    try {
      const runner = runtime.createWorkflowRunner();
      let world;
      for (const { template: { kind, outputs: [port] } } of sources) {
        runner.registerExecutor(kind, async () => ({ outputs: { [port.id]: { kind: 'worldgen.' + port.id, fields: fields[kind] } } }));
      }
      runner.registerExecutor(plan.template.kind, async ({ inputs }) => {
        const request = Object.assign({ version: 1 }, ...Object.values(inputs).map(input => input.fields), fields[plan.template.kind]);
        const requestPath = join(stage, 'request.json');
        await save(requestPath, request);
        notify(`Generate ${JSON.stringify(request.seed)} with worldgen-studio`);
        const manifest = await runWorldgen(worldgen, requestPath, stage, signal);
        const { override, pinned } = producers.receipt.worldgen;
        if (!override && manifest.worldgen.commit !== pinned) throw new Error(`worldgen-studio was built from ${manifest.worldgen.commit}, not from the pinned ${pinned}`);
        world = await readPlan(stage, request, manifest);
        await save(join(stage, 'manifest.json'), manifest);
        const { width, height, spacing } = manifest.grid;
        notify(`${width} × ${height} pixels at ${spacing} m, ${world.routes.settlements.length} settlements, ${world.routes.ways.length} ways`);
        return { outputs: Object.fromEntries(outputs.map(({ key }) => [key, { kind: 'worldgen.' + key, ...manifest.files[key] }])) };
      });
      const run = { runId: id, workflow: graph, input: {} };
      const result = await runner.dispatch({ ...run, signal });
      signal?.throwIfAborted();
      if (result.status !== 'succeeded') throw new Error(result.error?.message ?? 'Worldgen workflow failed');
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

  async function completed(id) {
    checkRunId(id);
    const root = join(out, 'runs', id);
    const receipt = Bun.file(join(root, receiptName));
    if (!await receipt.exists()) return undefined;
    const { schema, evidence, files } = await receipt.json();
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

  async function metrics(id) {
    if (!await completed(id)) throw new Error('Unknown Worldgen run');
    const [manifest, routes] = await Promise.all(['manifest.json', 'routes.json'].map(name => readJson(join(out, 'runs', id, name))));
    const { minMetres, maxMetres } = manifest.files.heightfield;
    const count = kind => routes.settlements.filter(settlement => settlement.kind === kind).length;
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
