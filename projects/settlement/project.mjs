import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { buildAuthor } from '../../src/author.mjs';
import { downloadRoles } from '../../src/asset-downloads.ts';
import { createSettlementCatalog, isObject, settlementCatalogSource, settlementSettings, showcase } from './catalog.mjs';
import { artifactNames, digest, generateProp, readProducerCatalog } from './producer.mjs';
import { buildSettlementViewer } from './viewer.mjs';

export const options = Object.fromEntries(['asset-tooling', 'workflow-editor', 'workflow-runner', 'producer-workspace']
  .map(key => [key, { type: 'string' }]));
const maxDocumentBytes = 256 * 1024;
const save = (path, value) => Bun.write(path, JSON.stringify(value, null, 2) + '\n');
const load = (root, name) => import(pathToFileURL(join(root, 'dist', name + '.js')).href);
const receiptName = 'workflow.receipt.json';
const generatedReceipt = 'settlement-workflow-run-v1';
const runId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const workflowFiles = ['workflow.json', 'workflow.html', 'explore.html'];
const productDirectory = (index, assetId) => 'assets/' + String(index + 1).padStart(3, '0') + '-' + assetId;

function checkRunId(id) {
  if (!runId.test(id)) throw new Error('Invalid settlement run ID');
}

async function checkRunFile(root, ref) {
  if (!isObject(ref) || !Number.isSafeInteger(ref.byteLength) || ref.byteLength < 1 ||
      typeof ref.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(ref.sha256)) {
    throw new Error('Invalid run artifact reference');
  }
  const bytes = await readFile(join(root, ref.path));
  if (bytes.length !== ref.byteLength || digest(bytes) !== ref.sha256) throw new Error('Corrupt settlement run artifact: ' + ref.path);
}

export async function openProject(values, studio) {
  const workspace = resolve(studio, '..');
  const editor = resolve(values['workflow-editor'] ?? join(workspace, 'workflow-editor'));
  const runnerRoot = resolve(values['workflow-runner'] ?? join(workspace, 'workflow-runner'));
  const assets = resolve(values['asset-tooling'] ?? join(workspace, 'asset-tooling'));
  const out = resolve(values.out ?? join(studio, 'artifacts/settlement'));
  const cache = resolve(values['producer-workspace'] ?? join(out, '.asset-workspaces'));
  const [persistence, compiler, core, runtime, producerCatalog] = await Promise.all([
    load(editor, 'persistence'), load(editor, 'compiler'), load(editor, 'core'), load(runnerRoot, 'index'),
    readProducerCatalog(assets),
  ]);
  const catalog = createSettlementCatalog(producerCatalog);
  const author = await buildAuthor({ editor, catalogSource: settlementCatalogSource(catalog), project: {
    title: 'Settlement props', catalogName: 'Settlement props', graphLabel: 'Settlement prop workflow graph',
    saveName: 'settlement.workflow.json', hostedHint: 'Connect the props you want to generate to Inspect generated props.',
    offlineHint: 'Edit the graph and save it to run it in the local studio.', viewerAction: 'Inspect generated props',
  } });

  function compile(text) {
    if (Buffer.byteLength(text) > maxDocumentBytes) throw new Error('Workflow exceeds 256 KiB');
    const file = persistence.parseWorkflowEditorDocumentFile(text);
    const { document } = persistence.restoreWorkflowEditorDocumentFile(file);
    const nodes = new Map(document.nodes.map(node => [node.id, node]));
    const end = document.nodes.filter(node => node.kind === showcase.kind);
    if (nodes.size !== document.nodes.length) throw new Error('Duplicate settlement node ID');
    if (end.length !== 1) throw new Error('Add one Inspect generated props node');
    if (document.triggers?.length) throw new Error('Settlement workflows run on demand');
    const settings = new Map();
    for (const node of document.nodes) {
      const template = catalog.templates.get(node.kind);
      if (!template || node.workflowRef || node.composition || node.templateRef) throw new Error('Unsupported settlement node: ' + node.kind);
      for (const side of ['inputs', 'outputs']) {
        if (!isDeepStrictEqual(node[side] ?? [], template[side])) throw new Error('Invalid ports on ' + node.label);
      }
      if (node.kind === showcase.kind) {
        if (!isDeepStrictEqual(node.data, {})) throw new Error('The review node has no settings');
      } else {
        settings.set(node.id, settlementSettings(catalog.entries.get(node.kind), node.data));
      }
    }
    const selected = new Set();
    for (const edge of document.edges) {
      if (!settings.has(edge.sourceNodeId) || edge.sourcePortId !== 'asset' ||
          edge.targetNodeId !== end[0].id || edge.targetPortId !== 'assets' || selected.has(edge.sourceNodeId)) {
        throw new Error('Connect each selected prop to Inspect generated props once');
      }
      selected.add(edge.sourceNodeId);
    }
    if (!selected.size) throw new Error('Connect at least one prop to Inspect generated props');
    const executable = { ...document, nodes: document.nodes.filter(node => node.id === end[0].id || selected.has(node.id)), groups: [] };
    if (core.analyzeWorkflowEditorPortTypes(executable).some(item => item.type === 'incompatible-port-type')) {
      throw new Error('Incompatible settlement prop connection');
    }
    return { file: { ...file, document }, graph: compiler.compileWorkflowEditorDocument(executable), settings };
  }

  async function bake({ file, graph, settings }, id, notify = () => {}, { signal } = {}) {
    checkRunId(id);
    signal?.throwIfAborted();
    const stage = join(out, '.building-' + id), target = join(out, 'runs', id);
    await mkdir(join(out, 'runs'), { recursive: true });
    await mkdir(stage);
    try {
      const runner = runtime.createWorkflowRunner();
      const nodes = new Map(file.document.nodes.map((node, index) => [node.id, { index, label: node.label }]));
      let products;
      for (const entry of catalog.entries.values()) {
        runner.registerExecutor(entry.key, async ({ node, signal: executionSignal }) => {
          const { index, label } = nodes.get(node.id);
          const directory = productDirectory(index, entry.id);
          const destination = join(stage, directory), propCache = join(cache, entry.id);
          await Promise.all([mkdir(destination, { recursive: true }), mkdir(propCache, { recursive: true })]);
          notify('Generate ' + entry.label);
          const result = await generateProp(assets, propCache, destination, entry, settings.get(node.id), executionSignal);
          const { generation, model, producerRevision, blenderVersion } = result;
          const files = Object.fromEntries(Object.entries(result.files).map(([name, ref]) => [name, { ...ref, path: directory + '/' + ref.path }]));
          notify((generation.reused ? 'Reused ' : 'Built ') + entry.label);
          return { outputs: { asset: { kind: 'settlement.asset', nodeId: node.id, index, assetId: entry.id, key: entry.key,
            label, family: entry.family, files, generation, model, producerRevision, blenderVersion } } };
        });
      }
      runner.registerExecutor(showcase.kind, async ({ inputs }) => {
        products = [...inputs.assets].sort((a, b) => a.index - b.index);
        const generated = new Set(products.map(product => product.assetId));
        const shown = await Promise.all(products.map(async product => ({
          id: product.nodeId, assetId: product.assetId, label: product.label, family: product.family, status: 'generated',
          glb: await readFile(join(stage, product.files.model.path)), bounds: product.model.bounds,
          downloads: Object.fromEntries(downloadRoles.filter(name => product.files[name]).map(name => [name, product.files[name].path])),
        })));
        const inventory = [...catalog.entries.values()].filter(entry => !generated.has(entry.id)).map(entry => ({
          id: 'catalog:' + entry.id, assetId: entry.id, label: entry.label, family: entry.family, status: 'executable',
          evidence: 'Available from the Asset Tooling producer catalog.',
        }));
        notify('Build the settlement prop inspector');
        await Bun.write(join(stage, 'explore.html'), await buildSettlementViewer({ assets: [...shown, ...inventory] }));
        return { outputs: {} };
      });
      const request = { runId: id, workflow: graph, input: {} };
      const result = await runner.dispatch({ ...request, signal });
      signal?.throwIfAborted();
      if (result.status !== 'succeeded' || !products?.length) throw new Error(result.error?.message ?? 'Settlement workflow failed');
      await save(join(stage, 'workflow.json'), file);
      await Bun.write(join(stage, 'workflow.html'), author(file));
      const files = await Promise.all(workflowFiles.map(async path => {
        const bytes = await readFile(join(stage, path));
        return { path, sha256: digest(bytes), byteLength: bytes.length };
      }));
      await save(join(stage, receiptName), { schema: generatedReceipt, evidence: runtime.createWorkflowRunEvidence(request, result), files, products });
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
    const { schema, evidence, products, files } = await receipt.json();
    if (schema !== generatedReceipt || !Array.isArray(products) || !products.length || !Array.isArray(files) ||
        !isDeepStrictEqual(files.map(file => file?.path), workflowFiles) || evidence?.format !== runtime.workflowRunEvidenceFormat ||
        evidence.version !== 1 || evidence.runId !== id || !isObject(evidence.results)) {
      throw new Error('Invalid settlement workflow receipt');
    }
    const prefix = `/runs/${id}/`;
    const unique = new Set();
    const nodeIds = new Set();
    const productFiles = [];
    const assetOutputs = products.map(product => {
      const entry = catalog.entries.get(product?.key);
      if (!entry || !isObject(product.files) || product.assetId !== entry.id || typeof product.nodeId !== 'string' ||
          nodeIds.has(product.nodeId) || !Number.isSafeInteger(product.index) || product.index < 0 ||
          !isDeepStrictEqual(evidence.results[product.nodeId]?.outputs?.asset, product)) {
        throw new Error('Invalid settlement product receipt');
      }
      nodeIds.add(product.nodeId);
      const directory = productDirectory(product.index, entry.id);
      for (const [name, expected] of Object.entries(artifactNames(entry.key))) {
        const ref = product.files[name];
        if (ref?.path !== directory + '/' + expected) throw new Error('Missing settlement artifact reference: ' + name);
        productFiles.push(ref);
      }
      const key = unique.has(product.key) ? `${product.key}.${product.index + 1}` : product.key;
      unique.add(key);
      return { key, ...Object.fromEntries(downloadRoles.filter(name => product.files[name]).map(name => [name, prefix + product.files[name].path])) };
    });
    if (Object.values(evidence.results).filter(result => result?.outputs?.asset).length !== products.length) {
      throw new Error('Incomplete settlement product receipt');
    }
    await Promise.all([...files, ...productFiles].map(ref => checkRunFile(root, ref)));
    return { status: 'succeeded', events: [], viewer: prefix + 'explore.html', receipt: prefix + receiptName, assetOutputs };
  }

  async function metrics(id) {
    // completed() verifies the receipt and every product file before anything is read here.
    if (!await completed(id)) throw new Error('Unknown settlement run');
    const root = join(out, 'runs', id);
    const { products } = await Bun.file(join(root, receiptName)).json();
    const props = await Promise.all(products.map(async product => ({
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
