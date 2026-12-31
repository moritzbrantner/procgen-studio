import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { ExecutableWorkflow } from '@moritzbrantner/workflow-runner';
import { buildAuthor } from '../../src/author.ts';
import { loadWorkflowModule as load, openProducers } from '../../src/producers.ts';
import { runFailure } from '../../src/workflow-modules.ts';
import {
  textFlag, type CompiledWorkflow, type CompletedRun, type Metrics, type Notify, type DirectProject, type RunFile, type RunOptions, type StudioValues,
} from '../../src/project.ts';
import { downloadRoles, type AssetOutput } from '../../src/asset-downloads.ts';
import { createSettlementCatalog, isObject, settlementCatalogSource, settlementSettings, showcase, type PropSettings } from './catalog.ts';
import { artifactNames, digest, generateProp, readProducerCatalog, type Snapshot } from './producer.ts';
import { buildSettlementViewer } from './viewer.ts';

export const options = {
  'asset-tooling': { type: 'string' }, 'workflow-editor': { type: 'string' }, 'workflow-runner': { type: 'string' }, 'producer-workspace': { type: 'string' },
} as const;
export type SettlementWorkflow = CompiledWorkflow & { graph: ExecutableWorkflow; settings: Map<string, PropSettings> };
/** One generated prop, as its node hands it to the review node and as the receipt keeps it. */
type Product = Snapshot & { kind: 'settlement.asset'; nodeId: string; index: number; assetId: string; key: string; label: string; family: string };
type Receipt = {
  schema?: unknown; files?: RunFile[]; products?: Product[];
  evidence?: { format?: unknown; version?: unknown; runId?: unknown; results?: Record<string, { outputs?: { asset?: unknown } } | undefined> };
};
const maxDocumentBytes = 256 * 1024;
const save = (path: string, value: unknown) => Bun.write(path, JSON.stringify(value, null, 2) + '\n');
const receiptName = 'workflow.receipt.json';
const generatedReceipt = 'settlement-workflow-run-v1';
const runId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const workflowFiles = ['workflow.json', 'workflow.html', 'explore.html'];
const productDirectory = (index: number, assetId: string) => 'assets/' + String(index + 1).padStart(3, '0') + '-' + assetId;

const artifactKeys = ['archive', 'model', 'recipe', 'descriptor', 'provenance', 'lineage'] as const;
/** The files of a product that the Studio offers, by role, each under `prefix`. */
function downloads(product: Pick<Product, 'files'>, prefix: string): Omit<AssetOutput, 'key'> {
  const files: Partial<Record<string, RunFile>> = product.files;
  return Object.fromEntries(downloadRoles.flatMap(role => files[role] ? [[role, prefix + files[role].path]] : []));
}

function checkRunId(id: string) {
  if (!runId.test(id)) throw new Error('Invalid settlement run ID');
}

async function checkRunFile(root: string, ref: RunFile) {
  if (!isObject(ref) || !Number.isSafeInteger(ref.byteLength) || ref.byteLength < 1 ||
      typeof ref.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(ref.sha256)) {
    throw new Error('Invalid run artifact reference');
  }
  const bytes = await readFile(join(root, ref.path));
  if (bytes.length !== ref.byteLength || digest(bytes) !== ref.sha256) throw new Error('Corrupt settlement run artifact: ' + ref.path);
}

export async function openProject(values: StudioValues, studio: string): Promise<DirectProject<SettlementWorkflow>> {
  const producers = await openProducers(values, studio);
  const editor = producers.paths['workflow-editor'], assets = producers.paths['asset-tooling'];
  const out = resolve(textFlag(values, 'out') ?? join(studio, 'artifacts/settlement'));
  const cache = resolve(textFlag(values, 'producer-workspace') ?? join(out, '.asset-workspaces'));
  const [persistence, compiler, core, runtime, producerCatalog] = await Promise.all([
    load(editor, 'persistence'), load(editor, 'compiler'), load(editor, 'core'), load(producers.paths['workflow-runner'], 'index'),
    readProducerCatalog(assets),
  ]);
  const catalog = createSettlementCatalog(producerCatalog);
  const author = await buildAuthor({ editor, catalogSource: settlementCatalogSource(catalog), project: {
    title: 'Settlement props', catalogName: 'Settlement props', graphLabel: 'Settlement prop workflow graph',
    saveName: 'settlement.workflow.json', hostedHint: 'Connect the props you want to generate to Inspect generated props.',
    offlineHint: 'Edit the graph and save it to run it in the local studio.', viewerAction: 'Inspect generated props',
  } });

  function compile(text: string): SettlementWorkflow {
    if (Buffer.byteLength(text) > maxDocumentBytes) throw new Error('Workflow exceeds 256 KiB');
    const file = persistence.parseWorkflowEditorDocumentFile(text);
    const { document } = persistence.restoreWorkflowEditorDocumentFile(file);
    const nodes = new Map(document.nodes.map(node => [node.id, node]));
    const ends = document.nodes.filter(node => node.kind === showcase.kind), [end] = ends;
    if (nodes.size !== document.nodes.length) throw new Error('Duplicate settlement node ID');
    if (ends.length !== 1 || !end) throw new Error('Add one Inspect generated props node');
    if (document.triggers?.length) throw new Error('Settlement workflows run on demand');
    const settings: SettlementWorkflow['settings'] = new Map();
    for (const node of document.nodes) {
      const template = catalog.templates.get(node.kind ?? '');
      if (!template || node.workflowRef || node.composition || node.templateRef) throw new Error('Unsupported settlement node: ' + node.kind);
      for (const side of ['inputs', 'outputs'] as const) {
        if (!isDeepStrictEqual(node[side] ?? [], template[side])) throw new Error('Invalid ports on ' + node.label);
      }
      if (node.kind === showcase.kind) {
        if (!isDeepStrictEqual(node.data, {})) throw new Error('The review node has no settings');
      } else {
        const entry = catalog.entries.get(node.kind ?? '');
        if (!entry) throw new Error('Unsupported settlement node: ' + node.kind);
        settings.set(node.id, settlementSettings(entry, node.data));
      }
    }
    const selected = new Set<string>();
    for (const edge of document.edges) {
      if (!settings.has(edge.sourceNodeId) || edge.sourcePortId !== 'asset' ||
          edge.targetNodeId !== end.id || edge.targetPortId !== 'assets' || selected.has(edge.sourceNodeId)) {
        throw new Error('Connect each selected prop to Inspect generated props once');
      }
      selected.add(edge.sourceNodeId);
    }
    if (!selected.size) throw new Error('Connect at least one prop to Inspect generated props');
    const executable = { ...document, nodes: document.nodes.filter(node => node.id === end.id || selected.has(node.id)), groups: [] };
    if (core.analyzeWorkflowEditorPortTypes(executable).some(item => item.type === 'incompatible-port-type')) {
      throw new Error('Incompatible settlement prop connection');
    }
    return { file: { ...file, document }, graph: compiler.compileWorkflowEditorDocument(executable), settings };
  }

  async function bake({ file, graph, settings }: SettlementWorkflow, id: string, notify: Notify = () => {}, { signal }: RunOptions = {}): Promise<string> {
    checkRunId(id);
    signal?.throwIfAborted();
    const stage = join(out, '.building-' + id), target = join(out, 'runs', id);
    await mkdir(join(out, 'runs'), { recursive: true });
    await mkdir(stage);
    try {
      const runner = runtime.createWorkflowRunner();
      const nodes = new Map(file.document.nodes.map((node, index) => [node.id, { index, label: node.label }]));
      let products: Product[] | undefined;
      for (const entry of catalog.entries.values()) {
        runner.registerExecutor(entry.key, async ({ node, signal: executionSignal }) => {
          const source = nodes.get(node.id), chosen = settings.get(node.id);
          if (!source || !chosen) throw new Error('The graph has no prop called ' + node.id);
          const { index, label } = source;
          const directory = productDirectory(index, entry.id);
          const destination = join(stage, directory), propCache = join(cache, entry.id);
          await Promise.all([mkdir(destination, { recursive: true }), mkdir(propCache, { recursive: true })]);
          notify('Generate ' + entry.label);
          const result = await generateProp(assets, propCache, destination, entry, chosen, executionSignal);
          const { generation, model, producerRevision, blenderVersion } = result;
          const files = { ...result.files };
          for (const name of artifactKeys) files[name] = { ...files[name], path: directory + '/' + files[name].path };
          notify((generation.reused ? 'Reused ' : 'Built ') + entry.label);
          const asset: Product = { kind: 'settlement.asset', nodeId: node.id, index, assetId: entry.id, key: entry.key,
            label, family: entry.family, files, generation, model, producerRevision, blenderVersion };
          return { outputs: { asset } };
        });
      }
      runner.registerExecutor(showcase.kind, async ({ inputs }) => {
        products = [...inputs.assets as Product[]].sort((a, b) => a.index - b.index);
        const generated = new Set(products.map(product => product.assetId));
        const shown = await Promise.all(products.map(async product => ({
          id: product.nodeId, assetId: product.assetId, label: product.label, family: product.family, status: 'generated' as const,
          glb: await readFile(join(stage, product.files.model.path)), bounds: product.model.bounds,
          downloads: downloads(product, ''),
        })));
        const inventory = [...catalog.entries.values()].filter(entry => !generated.has(entry.id)).map(entry => ({
          id: 'catalog:' + entry.id, assetId: entry.id, label: entry.label, family: entry.family, status: 'executable' as const,
          evidence: 'Available from the Asset Tooling producer catalog.',
        }));
        notify('Build the settlement prop inspector');
        await Bun.write(join(stage, 'explore.html'), await buildSettlementViewer({ assets: [...shown, ...inventory] }));
        return { outputs: {} };
      });
      const request = { runId: id, workflow: graph, input: {} };
      const result = await runner.dispatch({ ...request, ...(signal ? { signal } : {}) });
      signal?.throwIfAborted();
      if (result.status !== 'succeeded' || !products?.length) throw runFailure(result, 'Settlement workflow failed');
      await save(join(stage, 'workflow.json'), file);
      await Bun.write(join(stage, 'workflow.html'), author(file));
      const files = await Promise.all(workflowFiles.map(async path => {
        const bytes = await readFile(join(stage, path));
        return { path, sha256: digest(bytes), byteLength: bytes.length };
      }));
      await save(join(stage, receiptName), { schema: generatedReceipt, producers: producers.receipt, evidence: runtime.createWorkflowRunEvidence(request, result), files, products });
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
    const { schema, evidence, products, files }: Receipt = await receipt.json();
    if (schema !== generatedReceipt || !Array.isArray(products) || !products.length || !Array.isArray(files) ||
        !isDeepStrictEqual(files.map(file => file?.path), workflowFiles) || evidence?.format !== runtime.workflowRunEvidenceFormat ||
        evidence.version !== 1 || evidence.runId !== id || !isObject(evidence.results)) {
      throw new Error('Invalid settlement workflow receipt');
    }
    const prefix = `/runs/${id}/`;
    const { results } = evidence;
    const unique = new Set<string>();
    const nodeIds = new Set<string>();
    const productFiles: RunFile[] = [];
    const assetOutputs = products.map(product => {
      const entry = catalog.entries.get(product?.key);
      if (!entry || !isObject(product.files) || product.assetId !== entry.id || typeof product.nodeId !== 'string' ||
          nodeIds.has(product.nodeId) || !Number.isSafeInteger(product.index) || product.index < 0 ||
          !isDeepStrictEqual(results[product.nodeId]?.outputs?.asset, product)) {
        throw new Error('Invalid settlement product receipt');
      }
      nodeIds.add(product.nodeId);
      const directory = productDirectory(product.index, entry.id);
      const names = artifactNames(entry.key);
      for (const name of artifactKeys) {
        const ref = product.files[name];
        if (ref?.path !== directory + '/' + names[name]) throw new Error('Missing settlement artifact reference: ' + name);
        productFiles.push(ref);
      }
      const key = unique.has(product.key) ? `${product.key}.${product.index + 1}` : product.key;
      unique.add(key);
      return { key, ...downloads(product, prefix) };
    });
    if (Object.values(results).filter(result => result?.outputs?.asset).length !== products.length) {
      throw new Error('Incomplete settlement product receipt');
    }
    await Promise.all([...files, ...productFiles].map(ref => checkRunFile(root, ref)));
    return { status: 'succeeded', events: [], viewer: prefix + 'explore.html', receipt: prefix + receiptName, assetOutputs };
  }

  async function metrics(id: string): Promise<Metrics> {
    // completed() verifies the receipt and every product file before anything is read here.
    if (!await completed(id)) throw new Error('Unknown settlement run');
    const root = join(out, 'runs', id);
    const { products = [] }: Receipt = await Bun.file(join(root, receiptName)).json();
    const props = await Promise.all(products.map(async (product): Promise<{ label: string; triangles: number; bytes: number }> => ({
      label: product.label,
      triangles: (await Bun.file(join(root, product.files.descriptor.path)).json()).triangles,
      bytes: product.files.model.byteLength,
    })));
    return {
      Props: props.length,
      Triangles: props.reduce((sum, prop) => sum + prop.triangles, 0),
      'Model size (MB)': Math.round(props.reduce((sum, prop) => sum + prop.bytes, 0) / 1e4) / 100,
      ...(props.length <= 8 ? Object.fromEntries(props.map((prop, index) => [
        props.filter(other => other.label === prop.label).length > 1 ? `${prop.label} ${index + 1} triangles` : `${prop.label} triangles`,
        prop.triangles,
      ])) : {}),
    };
  }
  return { out, workflow: join(import.meta.dir, 'workflow.json'), maxDocumentBytes, supportsCancellation: true, author, compile, bake, completed, metrics };
}
