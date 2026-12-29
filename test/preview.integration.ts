// Real integration: the Geometry project's preview through the project adapter, Asset Tooling's preview session
// (moritzbrantner/asset-tooling#1454) and the pinned Blender. Run it explicitly; it is not part of `bun test ./test`:
//
//   GEOMETRY_ASSET_TOOLING=/abs/asset-tooling ASSET_TOOLING_BLENDER=/abs/blender-5.3.0/blender BLENDER_TESTS=1 \
//     bun test ./test/preview.integration.ts
//
// A preview is checked against the run: every node of the starter chain, and a Town House, has in a preview the bytes
// a run of the same graph writes. The control is a changed value: its preview's bytes are not the run's, and the tube's
// vertex count is the one the group's specification gives (spiral points × Resolution), so a preview that ignored the
// value would be caught twice. The counts of what ran come from the producer's own results, not from Studio's memo.
// Missing prerequisites fail the file; nothing here is skipped.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openProject } from '../projects/geometry/project.ts';
import { pinnedCheckout } from '../src/producers.ts';
import type { PreviewOptions } from '../src/project.ts';
import type { GeometryProject } from '../projects/geometry/project.ts';
import type { createGeometryPreview } from '../projects/geometry/preview.ts';
import type { SavedFile, SavedNode, SavedRun } from './graph.ts';

const studio = resolve(import.meta.dir, '..');
const assets = resolve(process.env.GEOMETRY_ASSET_TOOLING ?? pinnedCheckout('asset-tooling'));
const editor = resolve(process.env.WORKFLOW_EDITOR_TEST_DIR ?? pinnedCheckout('workflow-editor'));
const runner = resolve(process.env.WORKFLOW_RUNNER_TEST_DIR ?? pinnedCheckout('workflow-runner'));
const blender = process.env.ASSET_TOOLING_BLENDER;
const missing = [
  [join(assets, 'src/geometry-preview.ts'), 'Asset Tooling with the preview session, moritzbrantner/asset-tooling#1454 (GEOMETRY_ASSET_TOOLING)'],
  [join(editor, 'dist/persistence.js'), 'a built Workflow Editor (WORKFLOW_EDITOR_TEST_DIR)'],
  [join(runner, 'dist/index.js'), 'a built Workflow Runner (WORKFLOW_RUNNER_TEST_DIR)'],
].filter(([path]) => !existsSync(path!)).map(([path, what]) => `${what}: ${path} is missing`);
if (!blender || !existsSync(blender)) missing.push(`the pinned Blender (ASSET_TOOLING_BLENDER): ${blender ?? 'unset'}; see adapters/blender/release.json in Asset Tooling`);
if (missing.length) throw new Error('Preview integration prerequisites are missing:\n- ' + missing.join('\n- '));

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const saved: SavedFile = JSON.parse(await readFile(join(studio, 'projects/geometry/workflow.json'), 'utf8'));
const groupNodes = ['spiral', 'tube', 'cut', 'scatter', 'blocks'];
type Previewed = Awaited<ReturnType<ReturnType<typeof createGeometryPreview>['preview']>>;
type Wire = [sourceNodeId: string, sourcePortId: string, targetNodeId: string, targetPortId: string];
const timings: { change: string; seconds: number; ran: number; reused: number }[] = [];
let out: string, project: GeometryProject;

beforeAll(async () => {
  out = await mkdtemp(join(tmpdir(), 'preview-integration-'));
  project = await openProject({ out, 'asset-tooling': assets, 'workflow-editor': editor, 'workflow-runner': runner,
    ...(process.env.GEOMETRY_PRODUCER_CACHE ? { 'producer-cache': process.env.GEOMETRY_PRODUCER_CACHE } : {}) }, studio);
  expect(typeof project.preview).toBe('function');
}, 900_000);
afterAll(async () => {
  await project?.closePreview?.();
  console.log(JSON.stringify({ timings }, null, 2));
  if (out) await rm(out, { recursive: true, force: true });
});

/** A node from the catalog's own template, as the editor adds it. */
function added(label: string, id: string, data = {}): SavedNode {
  const template = project.catalog.templates.find(item => item.label === label);
  if (!template) throw new Error(`The library has no ${label}`);
  return { id, kind: template.kind, label, x: 0, y: 0, data: { ...template.data, ...data }, inputs: template.inputs, outputs: template.outputs };
}
const graph = (nodes: SavedNode[], edges: Wire[] = []): SavedFile => ({ ...saved, document: { nodes, edges: edges.map(([sourceNodeId, sourcePortId, targetNodeId, targetPortId]) =>
  ({ id: `${sourceNodeId}-${targetNodeId}-${targetPortId}`, sourceNodeId, sourcePortId, targetNodeId, targetPortId })) } });
const node = (file: SavedFile, id: string) => file.document.nodes.find(item => item.id === id)!;

async function show(file: SavedFile, id: string, label?: string) {
  const phases: string[] = [];
  const started = performance.now();
  const result = await project.preview!(JSON.stringify(file), id, { notify: (text: string) => phases.push(text) } as unknown as PreviewOptions) as Previewed;
  const ran = result.steps.filter(step => step.ran === 'preview' || step.ran === 'ordinary').map(step => step.node);
  const reused = result.steps.filter(step => step.ran === 'reused').map(step => step.node);
  if (label) timings.push({ change: label, seconds: Number(((performance.now() - started) / 1000).toFixed(3)), ran: ran.length, reused: reused.length });
  return { result, phases, ran, reused };
}
/** The SHA-256 of every file a preview's result names, by socket. */
async function previewDigests(result: Previewed) {
  const digests: Record<string, string> = {};
  for (const output of result.outputs) {
    digests[`${output.socket}.glb`] = sha256(await readFile(join(project.previews!, output.model!.replace('/previews/', ''))));
    if (output.sidecar) digests[`${output.socket}.sidecar`] = sha256(await readFile(join(project.previews!, output.sidecar.replace('/previews/', ''))));
  }
  return digests;
}
/** A run of the graph, and every node's output digests from its manifest. */
async function bake(file: SavedFile) {
  const id = crypto.randomUUID();
  const run = await project.bake(await project.compile(JSON.stringify(file)), id);
  const manifest: SavedRun = JSON.parse(await readFile(join(run, 'geometry.json'), 'utf8'));
  return { id, digests: Object.fromEntries(manifest.nodes.map(entry => [entry.id, Object.fromEntries(entry.outputs.flatMap(output =>
    [[`${output.socket}.glb`, output.glb.sha256], ...(output.sidecar ? [[`${output.socket}.sidecar`, output.sidecar.sha256]] : [])]))])) };
}
const vertices = (output: { description: string }) => Number(/mesh: (\d+) vertices/.exec(output.description)![1]);

test('a change to the last node runs that node alone, a change to the first runs the whole chain, and nothing else runs', async () => {
  const file = structuredClone(saved);
  const first = await show(file, 'blocks', 'starter chain of five groups, first request');
  expect(first.ran).toEqual(groupNodes);
  expect(first.result.steps.map(step => [step.node, step.ran])).toEqual([['spiral', 'preview'], ['tube', 'preview'], ['cutter', 'starter'], ['cut', 'preview'], ['scatter', 'preview'], ['blocks', 'preview']]);
  expect(first.phases).toContain('Evaluating Instance on Points');
  const again = await show(file, 'blocks', 'starter chain, nothing changed');
  expect([again.ran, again.reused]).toEqual([[], groupNodes]);
  node(file, 'blocks').data.scale += 0.5;
  const last = await show(file, 'blocks', 'starter chain, last node changed');
  expect([last.ran, last.reused]).toEqual([['blocks'], ['spiral', 'tube', 'cut', 'scatter']]);
  node(file, 'spiral').data.turns += 1;
  const changed = await show(file, 'blocks', 'starter chain, first node changed');
  expect([changed.ran, changed.reused]).toEqual([groupNodes, []]);
  // A node in the middle takes what is before it and nothing after it.
  node(file, 'tube').data.radius += 0.05;
  const middle = await show(file, 'tube', 'starter chain, preview of the second node after changing it');
  expect([middle.ran, middle.reused]).toEqual([['tube'], ['spiral']]);
}, 600_000);

test('every node of a preview has the bytes a run of the same graph writes, and a changed value does not', async () => {
  const file = structuredClone(saved);
  const run = await bake(file);
  for (const id of groupNodes) {
    expect(await previewDigests((await show(file, id)).result), `the preview of ${id}`).toEqual(run.digests[id]);
  }
  // The control. Curve to Mesh sweeps `Resolution` vertices round every point of the spiral (Resolution × Turns + 1).
  const spiral = node(file, 'spiral').data, tube = node(file, 'tube').data;
  const points = spiral.resolution * spiral.turns + 1;
  const before = (await show(file, 'tube')).result;
  expect(vertices(before.outputs[0]!)).toBe(points * tube.resolution);
  tube.resolution *= 2;
  const after = (await show(file, 'tube')).result;
  expect(vertices(after.outputs[0]!)).toBe(points * tube.resolution);
  expect(await previewDigests(after)).not.toEqual(run.digests.tube);
  // And the changed graph's run has the changed preview's bytes.
  expect(await previewDigests(after)).toEqual((await bake(file)).digests.tube);
}, 900_000);

test('a preview is no run: outside runs/, with no receipt and no cache entry', async () => {
  const cache = process.env.GEOMETRY_PRODUCER_CACHE ?? join(out, '.geometry-cache');
  const entries = async () => (await readdir(cache, { recursive: true })).filter(name => !name.startsWith('geometry-preview')).sort();
  const runs = async () => (await readdir(join(out, 'runs')).catch((): string[] => [])).sort();
  const before = { cache: await entries(), runs: await runs() };
  const file = structuredClone(saved);
  node(file, 'spiral').data.height += 0.25;
  const { result, ran } = await show(file, 'tube');
  expect(ran).toEqual(['spiral', 'tube']);
  expect({ cache: await entries(), runs: await runs() }).toEqual(before);
  const key = /^\/previews\/([0-9a-f]{64})\//.exec(result.outputs[0]!.model)![1]!;
  expect((await readdir(join(project.previews!, key))).sort()).toEqual(['geometry-nodes.preview.json', 'mesh.geometry.json', 'mesh.glb']);
  const marker = JSON.parse(await readFile(join(project.previews!, key, 'geometry-nodes.preview.json'), 'utf8'));
  expect(marker).toMatchObject({ schema: 'geometry-nodes-preview-v1', preview: true });
  // Its key is no run ID, so the run's own doors stay shut to it.
  await expect(project.completed(key)).rejects.toThrow('Invalid geometry run ID');
  await expect(project.publish!(key, { release: 'limestone-rocks', dryRun: true })).rejects.toThrow('Invalid geometry run ID');
}, 600_000);

test('a Town House builds its nodes once; then Windows and Wide Windows change it in a moment, with the bytes of a run', async () => {
  const house = (values = {}) => graph([added('Town House', 'house', values)]);
  const first = await show(house({ windows: 0.2 }), 'house', 'Town House, first request (builds its nodes)');
  expect(first.ran).toEqual(['house']);
  expect(first.result.steps[0]).toMatchObject({ ran: 'preview', built: true });
  expect(first.phases.some(text => /^Building Town House's nodes/.test(text))).toBe(true);
  expect(first.result.description).toMatch(/town house/i);
  const triangles = (result: Previewed) => Number(/(\d+) triangles/.exec(result.outputs[0]!.description)![1]);
  const many = await show(house({ windows: 1 }), 'house', 'Town House, Windows 1');
  expect(many.result.steps[0]).toMatchObject({ ran: 'preview', built: false });
  expect(triangles(many.result)).toBeGreaterThan(triangles(first.result));
  const narrow = await show(house({ windows: 1, wide_windows: 0 }), 'house', 'Town House, Wide Windows 0');
  const wide = await show(house({ windows: 1, wide_windows: 1 }), 'house', 'Town House, Wide Windows 1');
  expect(triangles(wide.result)).not.toBe(triangles(narrow.result));
  const back = await show(house({ windows: 0.2 }), 'house', 'Town House, Windows 0.2 again (kept)');
  expect([back.ran, back.reused]).toEqual([[], ['house']]);
  expect(await previewDigests(back.result)).toEqual(await previewDigests(first.result));
  // Against the run, for the values the owner asked about.
  const run = await bake(house({ windows: 1, wide_windows: 1 }));
  expect(await previewDigests(wide.result)).toEqual(run.digests.house);
  expect(await previewDigests(narrow.result)).not.toEqual(run.digests.house);
  const later = timings.filter(entry => /^Town House, W/.test(entry.change) && entry.ran === 1).map(entry => entry.seconds);
  expect(Math.max(...later)).toBeLessThan(timings.find(entry => /first request \(builds/.test(entry.change))!.seconds / 4);
}, 1_200_000);

test('a mesh operation in the chain runs as an ordinary step, and the preview says so', async () => {
  const file = graph([node(saved, 'spiral'), node(saved, 'tube'), added('Simplify Mesh', 'low', { triangles: 400 })],
    [['spiral', 'curve', 'tube', 'curve'], ['tube', 'mesh', 'low', 'mesh']]);
  const first = await show(file, 'low', 'Simplify Mesh after a tube (an ordinary step)');
  const step = first.result.steps.at(-1)!;
  expect(step).toMatchObject({ node: 'low', ran: 'ordinary' });
  expect(step.reason).toMatch(/Simplify Mesh is a mesh operation, which runs through its own runner: it ran as an ordinary step/);
  expect(first.phases.some(text => /it ran as an ordinary step/.test(text))).toBe(true);
  expect((await show(file, 'low')).reused).toContain('low');
}, 600_000);
