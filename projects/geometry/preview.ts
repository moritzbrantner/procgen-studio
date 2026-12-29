// The Geometry project's preview: one node of the graph as it is in the editor, with what it depends on, made by the
// producer's preview session (asset-tooling#1454). Nothing else of the graph runs.
//
// - A node's request is the one a run sends (catalog.ts `groupRequest`), with the producer's own checks.
// - A node whose request is unchanged is not run again: its values, the content of its inputs and the digests of the
//   library modules that make it name a directory under `root`, and a directory that exists is reused. So a change to
//   one node runs that node and the nodes after it, and nothing before it.
// - The files are previews: under `root`, outside runs/, with no workflow receipt. The producer writes no receipt and
//   no cache entry for them. A group of another runner (a mesh operation, a world mesh source) is the exception: the
//   producer runs it as an ordinary step, and says so.
import { createHash, randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, rename, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { messageOf, type Notify, type WorkflowDocument, type WorkflowEdge, type WorkflowNode } from '../../src/project.ts';
import { groupRequest, isFileSocket, socketKey, starterGeometry, starterKind, valueKindPrefix, type Group, type StarterEntry, type Template } from './catalog.ts';
import type { ListedGroup, OutputSummary, PreviewPhase, PreviewSession } from './contract.ts';
import type { GeometryProducer } from './producer.ts';
import { describeGeometry } from './sidecar.ts';

const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
/** Preview directories kept; beyond this the ones unused for longest are removed. */
const kept = 240;
const name = (node: Pick<WorkflowNode, 'id' | 'label'>) => node.label ?? node.id;

/** One output of a finished preview. `prints` identify its files' content, for the nodes that read them. */
type Output = {
  socket: string; port: string; material: boolean; file: string; sidecarFile: string | null; prints: string[]; description: string; summary?: OutputSummary;
};
/** A finished preview, kept in the directory `key`. */
type PreviewRecord = { key: string; ran: 'starter' | 'preview' | 'ordinary'; group: string | null; outputs: Output[] };
/** A node's input: a connected value, or another preview's files with what identifies their content. */
type Given = { value: unknown; prints?: string[] };
/** What a node gave: a value, or files. */
type Made = { value: unknown } | { record: PreviewRecord };
type StepFacts = { ran: 'reused' | PreviewRecord['ran']; seconds: number; built?: boolean; buildSeconds?: number; timing?: Record<string, number>; reason?: string; cache?: string };
type Sources = Awaited<ReturnType<GeometryProducer['sources']>>;
type PreviewOptions = { signal?: AbortSignal | undefined; notify?: Notify };

/** The nodes a node's output depends on, each after the nodes it reads, the node itself last. */
const incomingEdges = (document: WorkflowDocument): Map<string, WorkflowEdge[]> => Map.groupBy(document.edges, edge => edge.targetNodeId);

export function dependencyOrder(document: WorkflowDocument, nodeId: string, incoming = incomingEdges(document)): WorkflowNode[] {
  const nodes = new Map(document.nodes.map(node => [node.id, node]));
  const first = nodes.get(nodeId);
  if (!first) throw new Error('The graph has no node called ' + nodeId);
  const order: WorkflowNode[] = [], state = new Map<string, 'open' | 'done'>();
  const visit = (node: WorkflowNode) => {
    const { id } = node;
    if (state.get(id) === 'done') return;
    if (state.get(id) === 'open') throw new Error(`The graph has a circle through ${name(node)}`);
    state.set(id, 'open');
    for (const edge of incoming.get(id) ?? []) {
      const source = nodes.get(edge.sourceNodeId);
      if (!source) throw new Error(`${name(node)}: input ${edge.targetPortId} is connected to a node that is gone`);
      visit(source);
    }
    state.set(id, 'done');
    order.push(node);
  };
  visit(first);
  return order;
}

/** What the pane says while the producer works on a node. */
export function phaseText(phase: PreviewPhase, label: string): string {
  if (phase.phase === 'building') {
    const seconds = phase.expectedSeconds;
    const wait = seconds === null || seconds === undefined ? ', which can take half a minute the first time'
      : seconds >= 3 ? `, about ${Math.round(seconds)} s the first time` : '';
    return `Building ${phase.group}'s nodes${wait}. Later changes take a moment.`;
  }
  if (phase.phase === 'running') return `Evaluating ${label}`;
  return `${label}: ${phase.reason}`;
}

/**
 * `producer`: the loaded producer (producer.ts). `groups`: the catalog's groups by node kind. `listed`: the library's
 * listing by group name. `restore(text)` gives the editor's document; `checkNode(node)` refuses a node a run refuses.
 * `root` is the directory the previews are kept in, emptied when the first preview is asked for.
 */
type PreviewConfig = {
  producer: Pick<GeometryProducer, 'preview' | 'check' | 'parseSidecar' | 'sources'>;
  groups: ReadonlyMap<string, Group>;
  templates: ReadonlyMap<string, Pick<Template, 'description'>>;
  listed: ReadonlyMap<string, ListedGroup>;
  blenderVersion: string;
  restore: (text: string) => { document: WorkflowDocument };
  checkNode: (node: WorkflowNode) => void;
  root: string;
  cache: string;
  fixtures: string;
  resolveStarter?: (value: unknown) => StarterEntry | undefined;
};
export function createGeometryPreview({ producer, groups, templates, listed, blenderVersion, restore, checkNode, root, cache, fixtures,
  resolveStarter = value => starterGeometry.find(item => item.value === value) }: PreviewConfig) {
  let session: PreviewSession | undefined, emptied: Promise<unknown> | undefined;
  /** Finished previews by key, least recently used first. */
  const memo = new Map<string, PreviewRecord>();

  async function starter(node: WorkflowNode): Promise<PreviewRecord> {
    const entry = resolveStarter(node.data?.geometry);
    if (!entry) throw new Error(`${name(node)}: choose starter geometry`);
    const key = 'starter-' + entry.value;
    let record = memo.get(key);
    if (!record) {
      const directory = join(root, key);
      await mkdir(directory, { recursive: true });
      const files = [entry.glb, ...(entry.sidecar ? [entry.sidecar] : [])];
      await Promise.all(files.map(file => copyFile(join(entry.directory ?? fixtures, file), join(directory, file))));
      const prints = await Promise.all(files.map(async file => digest(await readFile(join(directory, file)))));
      if (entry.hash && entry.hash !== prints[0]) throw new Error('Imported mesh hash mismatch');
      const sidecar = entry.sidecar ? producer.parseSidecar(JSON.parse(await readFile(join(directory, entry.sidecar), 'utf8'))) : null;
      record = { key, ran: 'starter', group: null, outputs: [{ socket: 'Geometry', port: 'geometry', material: false, file: entry.glb, sidecarFile: entry.sidecar ?? null,
        prints, description: sidecar ? describeGeometry(sidecar) : 'mesh (GLB)' }] };
    }
    return record;
  }

  async function group(node: WorkflowNode, inputs: Record<string, Given>, sources: Sources, open: PreviewSession,
    { signal, notify }: { signal: AbortSignal | undefined; notify: Notify }): Promise<{ record: PreviewRecord; step: StepFacts }> {
    const template = groups.get(node.kind ?? '');
    if (!template) throw new Error(`${name(node)}: the library has no group for ${node.kind}`);
    const label = name(node);
    const request = groupRequest(template, node, Object.fromEntries(Object.entries(inputs).map(([port, given]) => [port, given.value])), blenderVersion);
    let values: Record<string, unknown>;
    try {
      // The producer's own check: the values a run would use, defaults filled in.
      ({ values } = producer.check({ ...template, supported: true, diagnostics: [] }, request));
    } catch (error) { throw new Error(`${label}: ${messageOf(error)}`); }
    const entry = listed.get(template.name);
    // What makes the group: its family's digest as the checkout has it now, or the listing's for another runner's group.
    const family = entry && sources.families[entry.family];
    const made = family ? [sources.runner, sources.interchange, family] : [entry?.digest ?? null];
    const key = digest(JSON.stringify({ group: template.name, made, blenderVersion, values,
      inputs: template.inputs.filter(isFileSocket).map(socket => [socket.name, inputs[socketKey(socket.name)]?.prints ?? null]) }));
    const known = memo.get(key);
    if (known) return { record: known, step: { ran: 'reused', seconds: 0 } };
    const stage = join(root, '.making-' + randomUUID());
    const started = performance.now();
    try {
      const result = await open.run(request, { outputDirectory: stage, ...(signal ? { signal } : {}), onPhase: phase => notify(phaseText(phase, label)) });
      const outputs: Output[] = [];
      for (const socket of template.outputs) {
        const produced = result.outputs[socket.name];
        if (!produced) throw new Error(`${label}: the producer returned no ${socket.name} output`);
        const material = socket.type === 'MATERIAL';
        const sidecar = producer.parseSidecar(JSON.parse(await readFile(produced.sidecar.path, 'utf8')));
        outputs.push({ socket: socket.name, port: socketKey(socket.name), material, file: basename(produced.glb.path), sidecarFile: basename(produced.sidecar.path),
          prints: [produced.glb.sha256, produced.sidecar.sha256], summary: produced.summary, description: material ? template.name : describeGeometry(sidecar) });
      }
      // Another pane may have finished the same request meanwhile: its directory holds the same bytes.
      await rename(stage, join(root, key)).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOTEMPTY' && error.code !== 'EEXIST') throw error; });
      const record: PreviewRecord = { key, ran: result.preview ? 'preview' : 'ordinary', group: template.name, outputs };
      return { record, step: { ran: record.ran, seconds: (performance.now() - started) / 1000,
        ...(result.preview ? { built: result.built, buildSeconds: result.buildSeconds, timing: result.timing } : { reason: result.reason, cache: result.cache }) } };
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error;
      const message = messageOf(error);
      throw new Error(message.startsWith(label) ? message : `${label}: ${message}`, { cause: error });
    } finally { await rm(stage, { recursive: true, force: true }); }
  }

  /**
   * Preview `nodeId` of the workflow in `text`. `notify` receives what is happening, in words for the pane. Returns the
   * node, what it does, its outputs with the addresses of their files, and every node it took with how each was made
   * (`preview`, `reused`, `ordinary` or `starter`).
   */
  async function preview(text: string, nodeId: string, { signal, notify = () => {} }: PreviewOptions = {}) {
    const started = performance.now();
    const { document } = restore(text);
    const incoming = incomingEdges(document);
    const order = dependencyOrder(document, nodeId, incoming);
    for (const node of order) checkNode(node);
    await (emptied ??= rm(root, { recursive: true, force: true }).then(() => mkdir(root, { recursive: true })));
    session ??= producer.preview?.({ cacheDirectory: cache });
    const open = session;
    if (!open) throw new Error('This Asset Tooling checkout has no preview');
    const sources = await producer.sources();
    const made = new Map<string, Made>(), used = new Set<string>();
    const steps: ({ node: string; label: string; group: string | null } & StepFacts)[] = [];
    for (const node of order) {
      signal?.throwIfAborted();
      if (node.kind?.startsWith(valueKindPrefix)) { made.set(node.id, { value: node.data?.value }); continue; }
      const inputs: Record<string, Given> = {};
      for (const edge of incoming.get(node.id) ?? []) {
        if (Object.hasOwn(inputs, edge.targetPortId)) throw new Error(`${name(node)}: input ${edge.targetPortId} has more than one connection`);
        const source = made.get(edge.sourceNodeId);
        if (!source) throw new Error(`${name(node)}: input ${edge.targetPortId} is connected to a node that is gone`);
        if ('value' in source) { inputs[edge.targetPortId] = { value: source.value }; continue; }
        const output = source.record.outputs.find(item => item.port === edge.sourcePortId);
        if (!output) throw new Error(`${name(node)}: input ${edge.targetPortId} is connected to an output that is gone`);
        const directory = join(root, source.record.key);
        inputs[edge.targetPortId] = { prints: output.prints, value: { kind: output.material ? 'material' : 'geometry', glb: join(directory, output.file),
          ...(output.sidecarFile ? { sidecar: join(directory, output.sidecarFile) } : {}) } };
      }
      const { record, step }: { record: PreviewRecord; step: StepFacts } = node.kind === starterKind ? { record: await starter(node), step: { ran: 'starter', seconds: 0 } }
        : await group(node, inputs, sources, open, { signal, notify });
      memo.delete(record.key);
      memo.set(record.key, record);
      used.add(record.key);
      made.set(node.id, { record });
      steps.push({ node: node.id, label: name(node), group: record.group, ...step });
    }
    for (const key of [...memo.keys()]) {
      if (memo.size <= kept) break;
      if (used.has(key)) continue;
      memo.delete(key);
      await rm(join(root, key), { recursive: true, force: true });
    }
    const target = order.at(-1), result = made.get(nodeId);
    if (!target || !result) throw new Error('The graph has no node called ' + nodeId);
    const template = templates.get(target.kind ?? ''), record = 'record' in result ? result.record : undefined;
    return {
      node: { id: target.id, label: name(target) }, group: record?.group ?? null, description: template?.description ?? '',
      ...('value' in result ? { value: result.value } : {}),
      outputs: record ? record.outputs.map(output => ({
        socket: output.socket, description: output.description, material: output.material,
        model: `/previews/${record.key}/${output.file}`,
        sidecar: output.sidecarFile ? `/previews/${record.key}/${output.sidecarFile}` : null,
      })) : [],
      steps, seconds: (performance.now() - started) / 1000,
    };
  }

  /** Ends the producer's Blenders. The next preview starts them again. */
  async function close() {
    const open = session;
    session = undefined;
    await open?.close();
  }

  return { preview, close };
}
