import { copyFile, mkdir, readFile, readdir, rename, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, relative, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { ExecutableWorkflow } from '@moritzbrantner/workflow-runner';
import { expandModules, isModule, modularStock } from './modules.ts';
import { createBlendExchange } from './blend.ts';
import { buildAuthor } from '../../src/author.ts';
import { loadWorkflowModule as load, openProducers } from '../../src/producers.ts';
import { runFailure } from '../../src/workflow-modules.ts';
import {
  isRecord, messageOf, textFlag, type CompiledWorkflow, type CompletedRun, type Metrics, type Notify, type Project, type RunFile, type RunOptions, type SavedReceipt, type StudioValues,
  type WorkflowDocument, type WorkflowNode, type WorkflowPort,
} from '../../src/project.ts';
import {
  createGeometryCatalog, catalogNotices, geometryCatalogSource, geometryConnectionErrors, groupRequest, isFileSocket, libraryKey,
  outputStem, reviewGeometryDocument, socketKey, starterEntry, starterGeometry, starterKind, upgradeGeometryDocument, valueKindPrefix, type GeometryCatalog, type StarterEntry,
} from './catalog.ts';
import type { BlenderStep, GeometryRequest, Library, OutputSummary } from './contract.ts';
import { createGeometryPreview } from './preview.ts';
import { buildGeometryPreviewViewer } from './preview-viewer.ts';
import { buildKit, loadProducer, type GeometryProducer } from './producer.ts';
import { publishRun } from './publish.ts';
import { describeGeometry } from './sidecar.ts';
import { readFinishes } from './stock-palette.ts';
import { buildGeometryViewer } from './viewer.ts';

export const options = {
  'asset-tooling': { type: 'string' }, 'workflow-editor': { type: 'string' }, 'workflow-runner': { type: 'string' }, 'producer-cache': { type: 'string' },
  lods: { type: 'boolean' },
  collision: { type: 'string' },
} as const;

/** `expanded` is the graph that runs, with every module opened. `file` stays as the person saved it. */
export type GeometryWorkflow = CompiledWorkflow & { expanded?: WorkflowDocument; graph: ExecutableWorkflow; notices?: string[] };
/** A file of a run, by its path in the run's directory. */
type FileRef = RunFile;
type KitFile = { path: string; byteLength: number };
type RunOutput = { socket: string; key: string; glb: FileRef; sidecar: FileRef | null; summary?: OutputSummary; material?: boolean; description: string };
type NodeRecord = { id: string; label: string; kind: string | undefined; outputs: RunOutput[] } & (
  | { group: string; cache: 'hit' | 'miss'; cacheKey: string; blenderVersion: string; request: GeometryRequest; receipt: FileRef; generationReceipt: FileRef; starter?: undefined }
  | { starter: { value: string; label: string; source: string }; group?: undefined; cache?: undefined; cacheKey?: undefined; receipt?: undefined; generationReceipt?: undefined }
);
/** `geometry.json` of a run: what every node made, and from what. */
export type RunManifest = {
  schema: string;
  library: Library;
  blenderVersion: string;
  producer: { checkout: string; revision: string | null; dirty: boolean | null; operation: string; entry: string };
  notices: string[];
  nodes: NodeRecord[];
  collision?: string;
  lods?: string;
};
/** The files one node hands to the next. */
type Handover = { kind: 'geometry' | 'material'; node: string; socket: string; glb: string; sidecar: string | null; description: string };
/** What this adapter offers beyond the Studio's contract, for the scripts and tests that build on it. */
export type GeometryProject = Omit<Project<GeometryWorkflow>, 'compile' | 'metrics'> & {
  compile(text: string): GeometryWorkflow & Required<Pick<GeometryWorkflow, 'expanded' | 'notices'>>;
  completed(id: string): Promise<CompletedRun | undefined>;
  metrics(id: string): Promise<Metrics>;
  organize(document: WorkflowDocument): WorkflowDocument;
  catalog: GeometryCatalog;
  geometrySources: GeometryProducer['sources'];
  notices: string[];
  closePreview?(): Promise<void>;
};
const maxDocumentBytes = 4 * 1024 * 1024;
const receiptName = 'workflow.receipt.json';
const receiptSchema = 'geometry-workflow-run-v1';
const manifestSchema = 'procgen-studio.geometry-run.v1';
const fixedFiles = ['geometry.json', 'explore.html', 'workflow.json', 'workflow.html'];
const runId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const save = (path: string, value: unknown) => Bun.write(path, JSON.stringify(value, null, 2) + '\n');
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const fixtures = join(import.meta.dir, 'fixtures');
const isObject = isRecord;
const portShape = (port: WorkflowPort) => ({ id: port.id, label: port.label, type: port.type, badge: port.badge, optional: port.optional === true });

function checkRunId(id: string) {
  if (!runId.test(id)) throw new Error('Invalid geometry run ID');
}

async function fileRef(root: string, path: string): Promise<FileRef> {
  const bytes = await readFile(join(root, path));
  return { path, sha256: digest(bytes), byteLength: bytes.length };
}

async function listFiles(root: string, directory = ''): Promise<string[]> {
  const entries = await readdir(join(root, directory), { withFileTypes: true });
  const files = await Promise.all(entries.map(entry => entry.isDirectory()
    ? listFiles(root, join(directory, entry.name)) : [join(directory, entry.name)]));
  return files.flat().sort();
}

export function buildEditor(editor: string, catalog: GeometryCatalog, { blend = false, preview = false } = {}) {
  return buildAuthor({ editor, catalogSource: geometryCatalogSource(catalog, join(import.meta.dir, 'catalog.ts')), project: {
    maxDocumentBytes: String(maxDocumentBytes), ...(blend ? { blend: 'Export .blend' } : {}), title: 'Geometry', catalogName: 'Geometry', graphLabel: 'Geometry Nodes workflow graph', saveName: 'geometry.workflow.json',
    hostedHint: 'Add groups from Nodes and connect their geometry. A connected value overrides the matching inspector setting.',
    offlineHint: 'A connected value overrides the matching inspector setting. Save the graph to run it in the local Studio.',
    viewerAction: 'Inspect geometry', nodeViewerAction: 'Inspect the selected node in 3D',
    // With a producer that has a preview session, the editor offers the preview pane.
    ...(preview ? { previewAction: 'Preview' } : {}),
  } });
}

export async function openProject(values: StudioValues, studio: string): Promise<GeometryProject> {
  // GEOMETRY_ASSET_TOOLING names another producer checkout for every command and test that does not pass one.
  const producers = await openProducers({ ...values, 'asset-tooling': values['asset-tooling'] ?? process.env.GEOMETRY_ASSET_TOOLING }, studio);
  const editor = producers.paths['workflow-editor'], assets = producers.paths['asset-tooling'];
  const flag = (name: string) => textFlag(values, name);
  const collision = flag('collision');
  const out = resolve(flag('out') ?? join(studio, 'artifacts/geometry'));
  // Asset Tooling's generation cache: an unchanged node is reused from here across runs.
  const cache = resolve(flag('producer-cache') ?? join(out, '.geometry-cache'));
  const [persistence, compiler, core, runtime, producer, layout] = await Promise.all([
    load(editor, 'persistence'), load(editor, 'compiler'), load(editor, 'core'), load(producers.paths['workflow-runner'], 'index'), loadProducer(assets), load(editor, 'layout'),
  ]);
  await mkdir(cache, { recursive: true });
  const listing = await producer.list({ cacheDirectory: cache });
  // Older or alternate producers may have no stock palette. Keep their numeric controls.
  const palette = Bun.file(join(assets, 'adapters/blender/geometry_nodes/stock.py'));
  const catalog = createGeometryCatalog(listing, await palette.exists() ? readFinishes(await palette.text()) : []);
  const templates = new Map(catalog.templates.map(template => [template.kind, template]));
  const groups = new Map(catalog.groups.map(group => [group.kind, group]));
  const blend = process.env.ASSET_TOOLING_BLENDER ? createBlendExchange({ out, assets, catalog, bake, compile }) : undefined;
  function starter(value: unknown): StarterEntry | undefined {
    const entry = starterEntry(value);
    return entry?.hash ? { ...entry, directory: join(out, 'imports') } : entry;
  }
  const author = await buildEditor(editor, catalog, { blend: Boolean(blend), preview: Boolean(producer.preview) });
  const name = (node: WorkflowNode) => `${node.label ?? node.kind} (${node.id})`;

  /** The editor's document from a saved file's text: restored, and typed from the library as the editor types it. */
  function restore(text: string) {
    if (Buffer.byteLength(text) > maxDocumentBytes) throw new Error('Geometry workflow exceeds 4 MiB');
    const file = persistence.parseWorkflowEditorDocumentFile(text);
    const restored = persistence.restoreWorkflowEditorDocumentFile(file).document;
    if (restored.triggers?.length) throw new Error('Geometry workflows run on demand');
    // A graph saved before geometry ports had kinds is typed from the library, with a notice, like the editor does.
    const upgrade = upgradeGeometryDocument(expandModules(restored).document, catalog);
    const nodes = new Map(upgrade.document.nodes.map(node => [node.id, node]));
    if (nodes.size !== upgrade.document.nodes.length) throw new Error('Duplicate geometry node ID');
    return { file, document: upgrade.document, nodes, notices: upgrade.notices };
  }

  /** Refuses a node that is not one of the catalog's, with its ports and its settings. */
  function checkNode(node: WorkflowNode) {
    const template = templates.get(node.kind ?? '');
    if (!template || node.workflowRef || node.composition || node.templateRef) throw new Error('Unsupported geometry node: ' + node.kind);
    for (const side of ['inputs', 'outputs'] as const) {
      if (!isDeepStrictEqual((node[side] ?? []).map(portShape), template[side].map(portShape))) throw new Error('Invalid ports on ' + name(node));
    }
    const data = isObject(node.data) ? node.data : {};
    if (node.kind === starterKind) {
      if (!isDeepStrictEqual(Object.keys(data), ['geometry']) || !starter(data.geometry)) {
        throw new Error(`${name(node)}: choose starter geometry: ${starterGeometry.map(entry => entry.value).join(', ')}`);
      }
    } else if (node.kind?.startsWith(valueKindPrefix)) {
      if (!isDeepStrictEqual(Object.keys(data), ['value'])) throw new Error(`${name(node)} has one setting, value`);
    }
  }

  function compile(text: string) {
    const { file, document, nodes, notices: upgraded } = restore(text);
    const review = reviewGeometryDocument(document, catalog);
    if (review.errors.length) throw new Error(review.errors.join('\n'));
    for (const node of document.nodes) checkNode(node);
    for (const edge of document.edges) {
      if (document.edges.filter(other => other.targetNodeId === edge.targetNodeId && other.targetPortId === edge.targetPortId).length > 1) {
        const target = nodes.get(edge.targetNodeId);
        throw new Error(`${target ? name(target) : edge.targetNodeId}: input ${edge.targetPortId} has more than one connection`);
      }
    }
    const incompatible = core.analyzeWorkflowEditorPortTypes(document).flatMap(item => item.type === 'incompatible-port-type' ? [item] : []);
    if (incompatible.length) {
      const describe = (nodeId: string, portId: string, side: 'inputs' | 'outputs') => {
        const node = nodes.get(nodeId), port = node?.[side]?.find(item => item.id === portId);
        return `${node?.label ?? nodeId} → ${port?.label ?? portId} (${port?.badge ?? 'unknown'})`;
      };
      throw new Error('Incompatible geometry connection: ' + incompatible.map(item =>
        `${describe(item.sourceNodeId, item.sourcePortId, 'outputs')} cannot feed ${describe(item.targetNodeId, item.targetPortId, 'inputs')}`).join('; '));
    }
    // Every geometry edge by the producer's accept rule, including the kind of the file a starter node chose.
    const kinds = geometryConnectionErrors(document, catalog, producer.accepts);
    if (kinds.length) throw new Error(kinds.join('\n'));
    const groupNodes = document.nodes.flatMap(node => {
      const group = groups.get(node.kind ?? '');
      return group ? [{ node, group }] : [];
    });
    if (!groupNodes.length) throw new Error('Add at least one group from the Geometry Nodes library');
    // The producer's own check of every node's values (types, limits, unsupported sockets) before anything runs.
    for (const { node, group } of groupNodes) {
      const allowed = new Set([libraryKey, ...group.inputs.filter(socket => !isFileSocket(socket)).map(socket => socketKey(socket.name))]);
      const extra = Object.keys(isObject(node.data) ? node.data : {}).find(key => !allowed.has(key));
      if (extra) throw new Error(`${name(node)} has no input called ${extra}`);
      const connected: Record<string, unknown> = {};
      for (const edge of document.edges.filter(item => item.targetNodeId === node.id)) {
        const source = nodes.get(edge.sourceNodeId);
        if (!source) continue;
        if (source.kind?.startsWith(valueKindPrefix)) connected[edge.targetPortId] = source.data?.value;
        // The files do not exist yet. Naming the connection lets the check refuse a material input without one.
        else if (group.inputs.some(socket => socket.type === 'MATERIAL' && socketKey(socket.name) === edge.targetPortId)) {
          connected[edge.targetPortId] = { kind: 'material', glb: `${source.id}.${edge.sourcePortId}` };
        }
      }
      try {
        producer.check({ ...group, supported: true, diagnostics: [] }, groupRequest(group, node, connected));
      } catch (error) { throw new Error(`${name(node)}: ${messageOf(error)}`); }
    }
    return { file: file.document.nodes.some(isModule) ? file : { ...file, document }, expanded: document, graph: compiler.compileWorkflowEditorDocument(document), notices: [...upgraded, ...review.notices] };
  }

  async function bake({ file, expanded = file.document, graph, notices = [] }: GeometryWorkflow, id: string, notify: Notify = () => {}, { signal }: RunOptions = {}): Promise<string> {
    checkRunId(id);
    signal?.throwIfAborted();
    const stage = join(out, '.building-' + id), target = join(out, 'runs', id);
    await mkdir(join(out, 'runs'), { recursive: true });
    await mkdir(join(stage, 'outputs'), { recursive: true });
    try {
      for (const notice of notices) notify('Library: ' + notice);
      const order = new Map(expanded.nodes.map((node, index) => [node.id, index]));
      const byId = new Map(expanded.nodes.map(node => [node.id, node]));
      const saved = (nodeId: string) => {
        const node = byId.get(nodeId);
        if (!node) throw new Error('The graph has no node called ' + nodeId);
        return node;
      };
      const stem = (nodeId: string) => `${String((order.get(nodeId) ?? 0) + 1).padStart(2, '0')}-${nodeId.replace(/[^A-Za-z0-9_-]+/g, '-')}`;
      const records = new Map<string, NodeRecord>();
      const runner = runtime.createWorkflowRunner();
      const describeInput = (given: unknown) => isObject(given) ? String(given.description) : 'nothing (empty geometry)';

      for (const group of catalog.groups) {
        runner.registerExecutor(group.kind, async ({ node: { id: nodeId }, inputs }) => {
          signal?.throwIfAborted();
          const node = saved(nodeId);
          const label = `${group.name} (${node.label === group.name ? nodeId : node.label})`;
          const request = groupRequest(group, node, inputs, catalog.blenderVersion);
          const received = group.inputs.filter(isFileSocket)
            .map(socket => `${socket.name} ← ${describeInput(inputs[socketKey(socket.name)])}`);
          notify(`${label}: run with ${received.length ? received.join(', ') : 'no geometry inputs'}`);
          const work = join(stage, 'nodes', stem(nodeId));
          const result = await producer.run(request, { outputDirectory: work, baseDirectory: stage, cacheDirectory: cache });
          signal?.throwIfAborted();
          const base = stem(nodeId);
          const copy = async (from: string, name: string) => { await copyFile(from, join(stage, 'outputs', name)); return fileRef(stage, join('outputs', name)); };
          const outputs: RunOutput[] = [];
          const values: Record<string, Handover> = {};
          for (const socket of group.outputs) {
            const produced = result.outputs[socket.name];
            if (!produced) throw new Error(`${label}: the producer returned no ${socket.name} output`);
            const key = outputStem(socket.name);
            const glb = await copy(produced.glb.path, `${base}.${key}.glb`);
            const sidecar = await copy(produced.sidecar.path, `${base}.${key}.geometry.json`);
            if (glb.sha256 !== produced.glb.sha256 || sidecar.sha256 !== produced.sidecar.sha256) throw new Error(`${label}: ${socket.name} changed while it was copied`);
            const sidecarDocument = producer.parseSidecar(JSON.parse(await readFile(join(stage, sidecar.path), 'utf8')));
            // A material's files hold no geometry: the group's plain colour, with the record that Bake Maps rebuilds it from.
            const material = socket.type === 'MATERIAL', description = material ? group.name : describeGeometry(sidecarDocument);
            outputs.push({ socket: socket.name, key, glb, sidecar, summary: produced.summary, ...(material ? { material } : {}), description });
            values[socketKey(socket.name)] = { kind: material ? 'material' : 'geometry', node: nodeId, socket: socket.name,
              glb: glb.path, sidecar: sidecar.path, description };
          }
          const receipt = await copy(result.receipt.path, `${base}.geometry-nodes.receipt.json`);
          const generationReceipt = await copy(result.generationReceipt.path, `${base}.generation.receipt.json`);
          // The request as sent: its geometry paths are relative to the run directory, where these files are kept.
          records.set(nodeId, { id: nodeId, label: node.label, kind: node.kind, group: group.name, cache: result.cache, cacheKey: result.cacheKey,
            blenderVersion: result.blenderVersion, request, outputs, receipt, generationReceipt });
          notify(`${label}: ${result.cache === 'hit' ? 'cache hit, reused the cached result' : 'cache miss, ran in Blender ' + result.blenderVersion} ` +
            `(cache key ${result.cacheKey.slice(0, 12)}) → ${outputs.map(output => `${output.socket}: ${output.description}`).join('; ')}`);
          return { outputs: values };
        });
      }
      runner.registerExecutor(starterKind, async ({ node: { id: nodeId } }) => {
        const node = saved(nodeId);
        const entry = starter(node.data?.geometry);
        if (!entry) throw new Error(`${name(node)}: choose starter geometry`);
        const base = stem(nodeId);
        const copy = async (name: string, as: string) => { await copyFile(join(entry.directory ?? fixtures, name), join(stage, 'outputs', as)); return fileRef(stage, join('outputs', as)); };
        const glb = await copy(entry.glb, `${base}.geometry.glb`);
        if (entry.hash && entry.hash !== glb.sha256) throw new Error('Imported mesh hash mismatch');
        const sidecar = entry.sidecar ? await copy(entry.sidecar, `${base}.geometry.geometry.json`) : null;
        const sidecarDocument = sidecar ? producer.parseSidecar(JSON.parse(await readFile(join(stage, sidecar.path), 'utf8'))) : null;
        if (sidecarDocument && (sidecarDocument.glb.sha256 !== glb.sha256 || sidecarDocument.glb.byteLength !== glb.byteLength)) {
          throw new Error(`Starter geometry ${entry.value}: its sidecar does not pin its GLB`);
        }
        const description = sidecarDocument ? describeGeometry(sidecarDocument) : 'mesh (GLB)';
        records.set(nodeId, { id: nodeId, label: node.label, kind: node.kind, starter: { value: entry.value, label: entry.label, source: relative(studio, join(entry.directory ?? fixtures, entry.glb)) },
          outputs: [{ socket: 'Geometry', key: 'geometry', glb, sidecar, description }] });
        notify(`Starter geometry (${node.label === 'Starter geometry' ? nodeId : node.label}): ${entry.label} → ${description}`);
        return { outputs: { geometry: { kind: 'geometry', node: nodeId, socket: 'Geometry', glb: glb.path,
          sidecar: sidecar ? sidecar.path : null, description } } };
      });
      for (const template of catalog.templates.filter(item => item.kind.startsWith(valueKindPrefix))) {
        runner.registerExecutor(template.kind, ({ node: { id: nodeId } }) => ({ outputs: { value: saved(nodeId).data?.value } }));
      }

      const request = { runId: id, workflow: graph, input: {} };
      const steps: BlenderStep[] = [];
      const cancel = signal ? { signal } : {};
      const result = await producer.warm(() => runner.dispatch({ ...request, ...cancel }), { cacheDirectory: cache, ...cancel, steps });
      for (const step of steps) if (step.reason) notify(`${step.recipe} ran in a Blender of its own: ${step.reason}`);
      signal?.throwIfAborted();
      if (result.status !== 'succeeded') throw runFailure(result, 'Geometry workflow failed');
      await rm(join(stage, 'nodes'), { recursive: true, force: true });
      const nodes = expanded.nodes.flatMap(node => records.get(node.id) ?? []);
      const manifest: RunManifest = { schema: manifestSchema, library: catalog.library, blenderVersion: catalog.blenderVersion,
        producer: producer.identity, notices, nodes };
      await save(join(stage, 'geometry.json'), manifest);
      // A local preview kit. Only triangle meshes can be placed by a kit consumer.
      const carried = producer.carried(nodes);
      const assets = nodes.flatMap(node => node.outputs.filter(output => (output.summary?.mesh?.triangles ?? 0) > 0 && !carried.has(output.glb.path))
        .map(output => ({ key: node.id, variant: output.key, path: output.glb.path })));
      if (assets.length) await save(join(stage, 'manifest.json'), { assets });
      if (values.lods || collision) {
        if (collision) {
          await copyFile(resolve(collision), join(stage, 'collision.recipe.json'));
          manifest.collision = 'collision.json';
        }
        notify('Build and check mesh levels in Asset Tooling');
        await buildKit({ assets: producer.identity.checkout, run: stage, cache, signal, notify, collision: Boolean(collision) });
        manifest.lods = 'lods/manifest.json';
        await save(join(stage, 'geometry.json'), manifest);
      }
      notify('Build the geometry inspector');
      await Bun.write(join(stage, 'explore.html'), await buildGeometryViewer({ manifest, read: path => readFile(join(stage, path)) }));
      await save(join(stage, 'workflow.json'), file);
      await Bun.write(join(stage, 'workflow.html'), author(file));
      const files = await Promise.all((await listFiles(stage)).map(path => fileRef(stage, path)));
      await save(join(stage, receiptName), { schema: receiptSchema, producers: producers.receipt, evidence: runtime.createWorkflowRunEvidence(request, result), files });
      signal?.throwIfAborted();
      await rename(stage, target);
      return target;
    } finally { await rm(stage, { recursive: true, force: true }); }
  }

  async function verified(id: string): Promise<{ root: string; manifest: RunManifest } | undefined> {
    checkRunId(id);
    const root = join(out, 'runs', id);
    const receipt = Bun.file(join(root, receiptName));
    if (!await receipt.exists()) return undefined;
    const { schema, evidence, files }: SavedReceipt = await receipt.json();
    if (schema !== receiptSchema || evidence?.runId !== id || !Array.isArray(files) ||
        !fixedFiles.every(name => files.some(file => file?.path === name)) || files.some(file => typeof file?.path !== 'string')) {
      throw new Error('Invalid geometry workflow receipt');
    }
    await Promise.all(files.map(async file => {
      const bytes = await readFile(join(root, file.path));
      if (bytes.length !== file.byteLength || digest(bytes) !== file.sha256) throw new Error('Corrupt geometry run artifact: ' + file.path);
    }));
    const manifest: RunManifest = await Bun.file(join(root, 'geometry.json')).json();
    if (manifest.schema !== manifestSchema || !Array.isArray(manifest.nodes)) throw new Error('Invalid geometry run manifest');
    const listed = new Set(files.map(file => file.path));
    for (const node of manifest.nodes) {
      for (const ref of [node.receipt, node.generationReceipt, ...node.outputs.flatMap(output => [output.glb, output.sidecar])]) {
        if (ref && !listed.has(ref.path)) throw new Error('Unverified geometry run artifact: ' + ref.path);
      }
    }
    if (manifest.lods && (manifest.lods !== 'lods/manifest.json' || !listed.has(manifest.lods) || !listed.has('lods/studio.json'))) {
      throw new Error('Unverified geometry LOD manifest');
    }
    if (manifest.collision && (!manifest.lods || manifest.collision !== 'collision.json' ||
        !listed.has(manifest.collision) || !listed.has('collision.recipe.json'))) {
      throw new Error('Unverified geometry collision catalog');
    }
    return { root, manifest };
  }

  async function completed(id: string): Promise<CompletedRun | undefined> {
    const run = await verified(id);
    if (!run) return undefined;
    const prefix = `/runs/${id}/`;
    const assetOutputs = run.manifest.nodes.flatMap(node => node.outputs.map(output => ({
      key: `${node.id}.${output.key}`, model: prefix + output.glb.path,
      ...(output.sidecar ? { sidecar: prefix + output.sidecar.path } : {}),
      ...(node.receipt ? { receipt: prefix + node.receipt.path, provenance: prefix + node.generationReceipt.path } : {}),
    })));
    return { status: 'succeeded', events: [], viewer: prefix + 'explore.html', receipt: prefix + receiptName, assetOutputs };
  }

  /** Hands a verified run to its release in Asset Tooling (publish.ts). */
  async function publish(id: string, { release, dryRun }: { release: string; dryRun: boolean }, notify: Notify = () => {}, { signal }: RunOptions = {}): Promise<string> {
    const run = await verified(id);
    if (!run) throw new Error(`No finished geometry run ${id} in ${out}`);
    const text = await readFile(join(run.root, 'workflow.json'), 'utf8');
    for (const notice of compile(text).notices) notify('Library: ' + notice);
    const { revision, dirty } = run.manifest.producer;
    if (dirty || producer.identity.dirty || revision !== producer.identity.revision) {
      const name = (item: { revision: string | null; dirty: boolean | null }) => `${item.revision}${item.dirty ? ' with local edits' : ''}`;
      notify(`The run was made with Asset Tooling ${name(run.manifest.producer)}. This is ${name(producer.identity)}`);
    }
    return publishRun({ assets, repository: producers.receipt['asset-tooling'].repository, release, id, text, out, dryRun, notify, signal });
  }

  async function metrics(id: string): Promise<Metrics> {
    const run = await verified(id);
    if (!run) throw new Error('Unknown geometry run');
    const groupNodes = run.manifest.nodes.filter(node => node.group);
    const entries: [string, number][] = [['Cache hits', groupNodes.filter(node => node.cache === 'hit').length], ['Blender runs', groupNodes.filter(node => node.cache === 'miss').length]];
    for (const node of groupNodes) {
      for (const output of node.outputs) {
        if (!output.summary) continue;
        const { mesh, pointCloud, curves, instances } = output.summary;
        const name = `${node.label ?? node.id} ${output.socket}`;
        if (mesh) entries.push([`${name} triangles`, mesh.triangles]);
        if (pointCloud) entries.push([`${name} points`, pointCloud.count]);
        if (curves) entries.push([`${name} curves`, curves.count]);
        if (instances && !mesh && !pointCloud) entries.push([`${name} instances`, instances.count]);
      }
    }
    if (run.manifest.lods) {
      const kit: { assets: (KitFile & { resources?: KitFile[] })[] } = await Bun.file(join(run.root, run.manifest.lods)).json();
      const descriptor: { assets: { lodChain: { levels: { triangles: number }[] } }[] } = await Bun.file(join(run.root, 'lods/studio.json')).json();
      const far = descriptor.assets.map(asset => asset.lodChain.levels.at(-1));
      const payload = new Map(kit.assets.flatMap(asset => [asset, ...(asset.resources ?? [])])
        .map(file => [file.path, file.byteLength]));
      entries.unshift(['Far triangles', far.reduce((sum, level) => sum + (level?.triangles ?? 0), 0)],
        ['Kit bytes', [...payload.values()].reduce((sum, bytes) => sum + bytes, 0)]);
    }
    return Object.fromEntries(entries.slice(0, 32));
  }

  // The preview (preview.ts): one node and what it depends on, through the producer's preview session, kept outside
  // runs/. A producer checkout without a session has none, and the editor then shows no preview.
  const previews = join(out, 'previews');
  const previewer = producer.preview ? createGeometryPreview({
    producer, groups, templates, listed: new Map(listing.groups.map(group => [group.name, group])), blenderVersion: catalog.blenderVersion,
    restore, checkNode, root: previews, cache, fixtures, resolveStarter: starter,
  }) : undefined;

  return {
    out, workflow: join(import.meta.dir, 'workflow.json'), maxDocumentBytes, supportsCancellation: true,
    organize: document => modularStock(document, layout.layoutWorkflowEditorDocument),
    blend, author, compile, bake, completed, publish, metrics, catalog, geometrySources: producer.sources, notices: catalogNotices(catalog),
    ...(previewer ? { preview: previewer.preview, previews, previewViewer: buildGeometryPreviewViewer, closePreview: previewer.close } : {}),
  };
}
