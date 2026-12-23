import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { buildAuthor } from '../../src/author.mjs';
import { openProducers } from '../../src/producers.mjs';
import { digest, readKit } from './kit.mjs';
import { viewer } from './viewer.mjs';

export const options = { baseline: { type: 'string' }, kits: { type: 'string' }, kit: { type: 'string', multiple: true },
  'workflow-editor': { type: 'string' }, 'workflow-runner': { type: 'string' } };
const input = { kind: 'string' };
const review = { id: 'foliage.review', kind: 'foliage.review', label: 'Compare LODs and collision', category: 'Inspection',
  data: {}, inputs: [{ id: 'pieces', label: 'Kit assets', cardinality: { min: 1 }, type: { kind: 'array', element: input } }], outputs: [] };
const files = ['workflow.json', 'workflow.html', 'explore.html'];
const receipt = 'workflow.receipt.json';
const runId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const maxDocumentBytes = 256 * 1024;
const load = (root, name) => import(pathToFileURL(join(root, 'dist', name + '.js')).href);

export async function openProject(values, studio) {
  const producers = await openProducers(values, studio, ['workflow-editor', 'workflow-runner']);
  const editor = producers.paths['workflow-editor'];
  const runtime = await load(producers.paths['workflow-runner'], 'index');
  const persistence = await load(editor, 'persistence'), compiler = await load(editor, 'compiler');
  const out = resolve(values.out ?? join(studio, 'artifacts/foliage'));
  const kits = resolve(values.kits ?? join(studio, '../worldgen/apps/web-three/public/kits'));
  const entries = (await Promise.all((values.kit ?? ['greyhaven-trees', 'woodland-bushes', 'ivy', 'moss'])
    .map(name => readKit(join(kits, name))))).flat();
  const comparison = values.baseline ? await readKit(resolve(values.baseline)) : [];
  const baseline = new Map(comparison.map(entry => [entry.key, entry]));
  if (baseline.size !== comparison.length) throw new Error('Duplicate baseline asset');
  const templates = entries.map(({ key, label, family }) => ({ id: key, kind: key, label, category: family,
    data: {}, inputs: [], outputs: [{ id: 'piece', label: 'Kit asset', type: input }] }));
  templates.push(review);
  const byKind = new Map(templates.map(t => [t.kind, t]));
  if (byKind.size !== templates.length) throw new Error('Duplicate kit asset');
  const author = await buildAuthor({ editor, catalogSource: `export const nodeTemplates=${JSON.stringify(templates)};
    export const nodeKinds=nodeTemplates.map(t=>t.kind); export const upgradeDocument=d=>d;`, project: {
    title: 'Foliage', catalogName: 'Foliage', graphLabel: 'Foliage inspection', saveName: 'foliage.workflow.json',
    hostedHint: 'Connect kit assets to Compare LODs and collision, then run.',
    viewerAction: 'Compare assets', nodeViewerAction: 'Inspect asset',
  } });
  function compile(text) {
    if (Buffer.byteLength(text) > maxDocumentBytes) throw new Error('Workflow exceeds 256 KiB');
    const file = persistence.parseWorkflowEditorDocumentFile(text);
    const { document } = persistence.restoreWorkflowEditorDocumentFile(file);
    const { nodes, edges } = document;
    const end = nodes.filter(n => n.kind === review.kind);
    const ids = new Set(nodes.map(n => n.id));
    if (end.length !== 1 || ids.size !== nodes.length || document.triggers?.length) throw new Error('Use one inspection node with unique node IDs');
    for (const node of nodes) {
      const t = byKind.get(node.kind);
      if (!t || node.workflowRef || node.composition || node.templateRef || !isDeepStrictEqual(node.data, {}) ||
          !isDeepStrictEqual(node.inputs, t.inputs) || !isDeepStrictEqual(node.outputs, t.outputs)) throw new Error('Invalid foliage node: ' + node.id);
    }
    if (!edges.length || edges.length !== nodes.length - 1 || new Set(edges.map(e => e.sourceNodeId)).size !== edges.length ||
        edges.some(e => !ids.has(e.sourceNodeId) || e.sourceNodeId === end[0].id || e.sourcePortId !== 'piece' ||
          e.targetNodeId !== end[0].id || e.targetPortId !== 'pieces')) throw new Error('Connect every asset once to the inspection node');
    return { file: { ...file, document }, graph: compiler.compileWorkflowEditorDocument(document) };
  }

  async function bake({ file, graph }, id, notify = () => {}, { signal } = {}) {
    if (!runId.test(id)) throw new Error('Invalid run ID');
    const runner = runtime.createWorkflowRunner(), assets = new Map(), resources = Object.create(null);
    const previousResources = Object.create(null);
    const stage = join(out, '.building-' + id), target = join(out, 'runs', id);
    for (const entry of entries) runner.registerExecutor(entry.key, async ({ node }) => {
      signal?.throwIfAborted();
      notify('Verify kit levels and resources for ' + entry.label);
      const asset = await entry.load(resources);
      if (values.baseline) {
        const match = baseline.get(entry.key);
        if (!match) throw new Error('Missing baseline asset: ' + entry.key);
        asset.baseline = await match.load(previousResources);
        if (!isDeepStrictEqual(asset.levels.map(l => l.variant), asset.baseline.levels.map(l => l.variant))) {
          throw new Error('Baseline levels differ: ' + entry.key);
        }
      }
      const label = file.document.nodes.find(source => source.id === node.id).label || entry.label;
      assets.set(node.id, { ...asset, id: node.id, label });
      return { outputs: { piece: node.id } };
    });
    let selected;
    runner.registerExecutor(review.kind, async ({ inputs }) => {
      selected = file.document.nodes.filter(n => inputs.pieces.includes(n.id)).map(n => assets.get(n.id));
      return { outputs: {} };
    });
    const request = { runId: id, workflow: graph, input: {} };
    const result = await runner.dispatch({ ...request, signal });
    if (result.status !== 'succeeded' || !selected?.length) throw new Error(result.error?.message ?? 'Foliage inspection failed');
    await mkdir(join(out, 'runs'), { recursive: true });
    await mkdir(stage);
    try {
      const pages = [JSON.stringify(file), author(file), await viewer(selected, Object.assign(resources, previousResources))];
      const hashes = {};
      for (const [index, path] of files.entries()) {
        await Bun.write(join(stage, path), pages[index]);
        hashes[path] = digest(pages[index]);
      }
      const describe = ({ key, source, generator, levels, collisionMesh, collision }) => ({ key, source, generator,
        ...(collisionMesh ? { convex: collisionMesh.convex === true, collisionVertices: collisionMesh.vertices.length } : {}),
        levels: levels.map(({ scene, ...level }) => level), collisionTriangles: collisionMesh?.triangles.length ?? (collision === 'none' ? 0 : null) });
      const products = selected.map(asset => ({ id: asset.id, ...describe(asset),
        ...(asset.baseline ? { baseline: describe(asset.baseline) } : {}) }));
      await Bun.write(join(stage, receipt), JSON.stringify({ hashes, producers: producers.receipt, products, evidence: runtime.createWorkflowRunEvidence(request, result) }, null, 2));
      signal?.throwIfAborted();
      await rename(stage, target);
      return target;
    } finally { await rm(stage, { recursive: true, force: true }); }
  }
  async function completed(id) {
    if (!runId.test(id)) return;
    const root = join(out, 'runs', id), record = Bun.file(join(root, receipt));
    if (!await record.exists()) return;
    const { hashes } = await record.json();
    for (const path of files) if (digest(await readFile(join(root, path))) !== hashes[path]) throw new Error('Changed inspection output: ' + path);
    return { status: 'succeeded', events: [], viewer: '/runs/' + id + '/explore.html', receipt: '/runs/' + id + '/' + receipt };
  }
  return { out, author, compile, bake, completed, maxDocumentBytes, workflow: join(import.meta.dir, 'workflow.json'), supportsCancellation: true };
}
