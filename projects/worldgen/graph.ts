// A saved Worldgen graph: what it may hold, and how it runs. Pure: the local adapter hands it the modules of the checkouts it
// opened and the worldgen-studio command, and a page its bundled modules and Worldgen's WebAssembly.
import type { ExecutableWorkflow, WorkflowRunResult } from '@moritzbrantner/workflow-runner';
import type { CompiledWorkflow, Notify, WorkflowNode } from '../../src/project.ts';
import { runFailure, type WorkflowModules } from '../../src/workflow-modules.ts';
import { sameJson } from '../../src/same-json.ts';
import { nodeTemplates, outputs, plan, sources, type Entry } from './catalog.ts';
import type { World, WorldRequest } from './world.ts';

/** `fields` holds the part of the request that each node fills, by the node's kind. */
export type WorldgenWorkflow = CompiledWorkflow & { graph: ExecutableWorkflow; fields: Record<string, Record<string, unknown>> };
export const maxDocumentBytes = 256 * 1024;
const templates = new Map(nodeTemplates.map(template => [template.kind, template]));

export function createCompiler({ persistence, compiler, core }: Pick<WorkflowModules, 'persistence' | 'compiler' | 'core'>) {
  return function compile(text: string): WorldgenWorkflow {
    if (new TextEncoder().encode(text).length > maxDocumentBytes) throw new Error('Workflow exceeds 256 KiB');
    const file = persistence.parseWorkflowEditorDocumentFile(text);
    const { document } = persistence.restoreWorkflowEditorDocumentFile(file);
    if (document.triggers?.length) throw new Error('Worldgen workflows run on demand');
    if (new Set(document.nodes.map(node => node.id)).size !== document.nodes.length) throw new Error('Duplicate Worldgen node ID');
    for (const node of document.nodes) {
      const template = templates.get(node.kind ?? '');
      if (!template || node.workflowRef || node.composition || node.templateRef) throw new Error('Unsupported Worldgen node: ' + node.kind);
      for (const side of ['inputs', 'outputs'] as const) {
        if (!sameJson(node[side] ?? [], template[side])) throw new Error('Invalid ports on ' + node.label);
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
    if (!sameJson(actual, expected)) throw new Error(`Connect ${new Intl.ListFormat('en-GB').format(sources.map(source => source.template.label))} to World Plan, once each`);
    if (core.analyzeWorkflowEditorPortTypes(document).some(item => item.type === 'incompatible-port-type')) throw new Error('Incompatible Worldgen connection');
    return { file: { ...file, document }, graph: compiler.compileWorkflowEditorDocument(document), fields };
  };
}

type Run = { runId: string; workflow: ExecutableWorkflow; input: Record<string, never> };
export type RunGraph = {
  runtime: WorkflowModules['index'];
  /** Has Worldgen make the request's files, and returns them checked. */
  produce(request: WorldRequest): Promise<World>;
  notify: Notify;
  signal?: AbortSignal | undefined;
};
/** Runs the graph with Workflow Runner and returns the world its World Plan node made. */
export async function runGraph({ graph, fields }: WorldgenWorkflow, id: string, { runtime, produce, notify, signal }: RunGraph):
Promise<{ world: World; run: Run; result: WorkflowRunResult }> {
  const runner = runtime.createWorkflowRunner();
  let world: World | undefined;
  for (const { template: { kind, outputs: [port] } } of sources) {
    if (!port) throw new Error(`${kind} has no output`);
    runner.registerExecutor(kind, async () => ({ outputs: { [port.id]: { kind: 'worldgen.' + port.id, fields: fields[kind] } } }));
  }
  runner.registerExecutor(plan.template.kind, async ({ inputs }) => {
    const request = Object.assign({ version: 1 }, ...Object.values(inputs).map(input => (input as { fields: Record<string, unknown> }).fields), fields[plan.template.kind]) as WorldRequest;
    notify(`Generate ${JSON.stringify(request.seed)} with Worldgen`);
    world = await produce(request);
    const { grid: { width, height, spacing }, files } = world.manifest;
    notify(`${width} × ${height} pixels at ${spacing} m, ${world.routes.settlements.length} settlements, ${world.routes.ways.length} ways`);
    return { outputs: Object.fromEntries(outputs.map(({ key }) => [key, { kind: 'worldgen.' + key, ...files[key] }])) };
  });
  const run = { runId: id, workflow: graph, input: {} };
  const result = await runner.dispatch({ ...run, ...(signal ? { signal } : {}) });
  signal?.throwIfAborted();
  if (result.status !== 'succeeded') throw runFailure(result, 'Worldgen workflow failed');
  if (!world) throw new Error('The Worldgen workflow finished without a world');
  return { world, run, result };
}
