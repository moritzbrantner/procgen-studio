// Real integration: the saved Geometry workflow through `bun src/cli.ts bake`, the project adapter, Asset Tooling's
// Geometry Nodes operations and the pinned Blender. Run it explicitly; it is not part of `bun test ./test`:
//
//   GEOMETRY_ASSET_TOOLING=/abs/asset-tooling ASSET_TOOLING_BLENDER=/abs/blender-5.3.0/blender BLENDER_TESTS=1 \
//     bun test ./test/geometry.integration.ts
//
// Asset Tooling must include moritzbrantner/asset-tooling#1109 (geometry kinds, the Spiral, Points to Curve and Instance
// on Points groups, sidecar v2). Missing prerequisites fail the file; nothing here is skipped. Geometry is measured
// with test/geometry-glb.ts, which shares no code with the producer or the viewer, against expectations derived from
// the groups' specifications (the analytic spiral, the requested radius, one instance per point).
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { distanceToMesh, glbInstances, glbTriangles, meshVolume, type Triangle, type Vec3 } from './geometry-glb.ts';
import { producerCopy, type ProducerEdit } from './producer-copy.ts';
import { cloudPoints, curvePolylines, type Polyline } from '../projects/geometry/sidecar.ts';
import { pinnedCheckout } from '../src/producers.ts';
import type { SavedFile, SavedOutput, SavedRun, SavedStep } from './graph.ts';
import type { WorkflowEdge } from '../src/project.ts';
import type { GeometryKind } from '../projects/geometry/contract.ts';

const studio = resolve(import.meta.dir, '..');
const assets = resolve(process.env.GEOMETRY_ASSET_TOOLING ?? pinnedCheckout('asset-tooling'));
const editor = resolve(process.env.WORKFLOW_EDITOR_TEST_DIR ?? pinnedCheckout('workflow-editor'));
const runner = resolve(process.env.WORKFLOW_RUNNER_TEST_DIR ?? pinnedCheckout('workflow-runner'));
const blender = process.env.ASSET_TOOLING_BLENDER;

const missing = [
  [join(assets, 'src/geometry-nodes.ts'), 'Asset Tooling with Geometry Nodes groups, moritzbrantner/asset-tooling#1109 (GEOMETRY_ASSET_TOOLING)'],
  [join(editor, 'dist/persistence.js'), 'a built Workflow Editor (WORKFLOW_EDITOR_TEST_DIR)'],
  [join(runner, 'dist/index.js'), 'a built Workflow Runner (WORKFLOW_RUNNER_TEST_DIR)'],
].filter(([path]) => !existsSync(path!)).map(([path, what]) => `${what}: ${path} is missing`);
if (!blender || !existsSync(blender)) missing.push(`the pinned Blender (ASSET_TOOLING_BLENDER): ${blender ?? 'unset'}; see adapters/blender/release.json in Asset Tooling`);
if (missing.length) throw new Error('Geometry integration prerequisites are missing:\n- ' + missing.join('\n- '));
const producer = await import(join(assets, 'src/geometry-nodes.ts'));
if (typeof producer.geometryKindAccepts !== 'function') throw new Error(`Asset Tooling at ${assets} has no geometryKindAccepts: it needs moritzbrantner/asset-tooling#1109`);

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const saved: SavedFile = JSON.parse(await readFile(join(studio, 'projects/geometry/workflow.json'), 'utf8'));
const untyped: SavedFile = JSON.parse(await readFile(join(studio, 'projects/geometry/fixtures/untyped.workflow.json'), 'utf8'));
const archSidecar = JSON.parse(await readFile(join(studio, 'projects/geometry/fixtures/arch-curve.geometry.json'), 'utf8'));
const catalogModule = await import('../projects/geometry/catalog.ts');
const listingFixture = JSON.parse(await readFile(join(studio, 'projects/geometry/listing-fixture.json'), 'utf8'));
const templates = catalogModule.createGeometryCatalog(listingFixture).templates;
type Mismatch = { type: string; edgeId: string };
type Box = { min: Vec3; max: Vec3 };
const cutter: Box = { min: [0.2, 0.9, -1], max: [2.5, 2.5, 1] };
const groupLabels = ['Spiral (spiral)', 'Curve to Mesh (tube)', 'Boolean Cut (cut)', 'Scatter on Surface (scatter)', 'Instance on Points (blocks)'];
const node = (file: SavedFile, id: string) => file.document.nodes.find(item => item.id === id)!;
let root: string, out: string;

async function bake(file: SavedFile, { into = out, assetTooling = assets } = {}) {
  const path = join(root, `workflow-${crypto.randomUUID()}.json`);
  await writeFile(path, JSON.stringify(file, null, 2));
  const child = Bun.spawn([process.execPath, 'src/cli.ts', 'bake', '--project', 'projects/geometry/project.ts', '--workflow', path,
    '--asset-tooling', assetTooling, '--workflow-editor', editor, '--workflow-runner', runner, '--out', into],
  { cwd: studio, stdout: 'pipe', stderr: 'pipe' });
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  return { code, stdout: stdout.trim(), stderr: stderr.trim(), events: stderr.trim().split('\n') };
}

async function readRun(dir: string) {
  const manifest: SavedRun = JSON.parse(await readFile(join(dir, 'geometry.json'), 'utf8'));
  const nodes: Record<string, any> = Object.fromEntries(manifest.nodes.map(entry => [entry.id, entry]));
  const bytes = (path: string) => readFile(join(dir, path));
  const output = (id: string, socket: string): SavedOutput => nodes[id].outputs.find((item: SavedOutput) => item.socket === socket);
  const triangles = async (id: string, socket: string) => glbTriangles(await bytes(output(id, socket).glb.path));
  const sidecar = async (id: string, socket: string) => JSON.parse(await readFile(join(dir, output(id, socket).sidecar.path), 'utf8'));
  const digests = Object.fromEntries(manifest.nodes.filter(entry => entry.group).flatMap(entry =>
    entry.outputs.flatMap(item => [[`${entry.id}.${item.socket}.glb`, item.glb.sha256], [`${entry.id}.${item.socket}.sidecar`, item.sidecar.sha256]])));
  return { dir, manifest, nodes, bytes, output, triangles, sidecar, digests };
}

type Baked = Awaited<ReturnType<typeof bake>>;
const cacheOf = (result: Baked, label: string) => {
  const line = result.events.find(event => event.startsWith(label + ':') && /cache (hit|miss)/.test(event));
  return /cache (hit|miss)/.exec(line ?? '')?.[1];
};
const caches = (result: Baked) => groupLabels.map(label => cacheOf(result, label));
const runs = async (dir: string) => existsSync(join(dir, 'runs')) ? (await readdir(join(dir, 'runs'))).sort() : [];
const filesUnder = async (dir: string) => existsSync(dir) ? (await readdir(dir, { recursive: true })).sort() : [];
const unique = (points: readonly Vec3[]) => [...new Map(points.map(p => [p.join(','), p])).values()];
const inside = (p: Vec3, box: Box, inset = 1e-4) => p.every((v, i) => v > box.min[i]! + inset && v < box.max[i]! - inset);
const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const area = (triangles: readonly Triangle[]) => triangles.reduce((sum, [a, b, c]) => {
  const u: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  return sum + Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
}, 0);
const polylineLength = (points: readonly Vec3[]) => points.slice(1).reduce((sum, p, i) => sum + distance(p, points[i]!), 0);
/** The largest difference between each tube vertex's distance to the nearest curve point and the radius. */
function radiusError(vertices: readonly Vec3[], curve: readonly Vec3[], radius: number) {
  return vertices.reduce((worst, v) => Math.max(worst, Math.abs(Math.min(...curve.map(p => distance(v, p))) - radius)), 0);
}
/**
 * The spiral the Spiral group specifies, in glTF's frame (+Y up; Blender's +Z is glTF's +Y and Blender's +Y is glTF's
 * −Z): floor(Resolution × Turns) + 1 points, counter-clockwise around the axis seen from above, the radius going
 * linearly from Start to End Radius and the height from 0 to Height. Derived from the group's description, not read
 * from any output.
 */
function analyticSpiral({ start_radius: start, end_radius: end, turns, height, resolution }: SavedFile['document']['nodes'][number]['data']) {
  const steps = Math.floor(resolution * turns);
  return Array.from({ length: steps + 1 }, (_, i): Vec3 => {
    const t = i / (resolution * turns), angle = 2 * Math.PI * i / resolution, r = start + (end - start) * t;
    return [r * Math.cos(angle), height * t, -r * Math.sin(angle)];
  });
}
const cutterCorners = [0, 1, 2, 3, 4, 5, 6, 7].map(i => [0, 1, 2].map(axis => (i >> axis) & 1 ? cutter.max[axis]! : cutter.min[axis]!));
/** Instances whose realized cutter block is missing from the mesh: every point's 8 corners at point + scale × corner. */
function missingInstances(points: readonly Vec3[], scale: number, vertices: readonly Vec3[]) {
  return points.filter(p => cutterCorners.some(corner => !vertices.some(v => distance(v, corner.map((c, i) => p[i]! + scale * c) as Vec3) < 1e-5))).length;
}

const libraryCopy = (name: string, module: string, edit: ProducerEdit) => producerCopy(assets, join(root, name), `adapters/blender/geometry_nodes/${module}`, edit);

function addNode(file: SavedFile, id: string, kind: string, data = {}) {
  const template = templates.find(item => item.kind === kind)!;
  file.document.nodes.push({ id, kind, label: id, x: 1700, y: 80, inputs: template.inputs, outputs: template.outputs, data: { ...template.data, ...data } });
}
const connect = (file: SavedFile, id: string, sourceNodeId: string, sourcePortId: string, targetNodeId: string, targetPortId: string) =>
  file.document.edges.push({ id, sourceNodeId, sourcePortId, targetNodeId, targetPortId });

let first: Awaited<ReturnType<typeof readRun>>;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'procgen-geometry-'));
  out = join(root, 'out');
});
afterAll(async () => { if (root && !process.env.GEOMETRY_KEEP_OUTPUT) await rm(root, { recursive: true, force: true }); });

test('the starter workflow chains Spiral, Curve to Mesh, Boolean Cut, Scatter on Surface and Instance on Points through the real producer', async () => {
  const result = await bake(saved);
  expect(result.code, result.stderr).toBe(0);
  expect(caches(result)).toEqual(['miss', 'miss', 'miss', 'miss', 'miss']);
  first = await readRun(result.stdout);
  const { manifest, nodes } = first;
  expect(manifest.blenderVersion).toBe('5.3.0');
  expect(manifest.library.id).toBe('asset-tooling.geometry-nodes');
  expect(manifest.producer.checkout).toBe(assets);
  expect(manifest.notices).toEqual([]);
  expect(manifest.nodes.map(entry => entry.id)).toEqual(['spiral', 'tube', 'cutter', 'cut', 'scatter', 'blocks']);
  // No committed curve: the only starter geometry is the cutter block.
  expect(manifest.nodes.filter(entry => entry.starter).map(entry => entry.starter!.source)).toEqual(['projects/geometry/fixtures/cutter-block.glb']);

  // Spiral: one poly curve whose every point is on the analytic spiral, written as sidecar v2 with its evaluated polyline.
  const settings = node(saved, 'spiral').data;
  const spiral = analyticSpiral(settings);
  expect(spiral).toHaveLength(65);
  const spiralSidecar = await first.sidecar('spiral', 'Curve');
  expect(spiralSidecar.schema).toBe('geometry-nodes-sidecar-v2');
  expect(spiralSidecar.curves.types).toEqual(['POLY']);
  const controls = Array.from({ length: spiralSidecar.curves.pointCount }, (_, i) => spiralSidecar.curves.positions.slice(3 * i, 3 * i + 3));
  expect(controls).toHaveLength(spiral.length);
  expect(Math.max(...controls.map((p, i) => distance(p, spiral[i]!)))).toBeLessThan(2e-5);
  // Negative control: a spiral 1 % wider is detected.
  expect(Math.max(...controls.map((p, i) => distance(p, analyticSpiral({ ...settings, start_radius: settings.start_radius * 1.01, end_radius: settings.end_radius * 1.01 })[i]!)))).toBeGreaterThan(0.01);
  // The viewer draws Blender's evaluated polyline, which for a poly curve is its points.
  const [drawn] = curvePolylines(spiralSidecar) as [Polyline];
  expect(drawn).toMatchObject({ type: 'POLY', evaluated: true });
  expect(drawn.points).toEqual(Array.from({ length: spiralSidecar.curves.evaluated.pointCount }, (_, i) => spiralSidecar.curves.evaluated.positions.slice(3 * i, 3 * i + 3)));
  expect(nodes.tube.request.geometry.Curve).toEqual({ glb: first.output('spiral', 'Curve').glb.path, sidecar: first.output('spiral', 'Curve').sidecar.path });
  expect(nodes.tube.request.values).toEqual({ Radius: 0.25, Resolution: 16, 'Fill Caps': true });

  // Curve to Mesh: one ring of 16 vertices per spiral point, every vertex the requested radius from the analytic spiral.
  const tube = await first.triangles('tube', 'Mesh');
  const tubeVertices = unique(tube.flat());
  expect(tubeVertices).toHaveLength(65 * 16);
  expect(radiusError(tubeVertices, spiral, 0.25)).toBeLessThan(1e-4);
  // Negative control: the same check fails for a radius the node did not ask for.
  expect(radiusError(tubeVertices, spiral, 0.3)).toBeGreaterThan(0.04);
  // A closed tube of a 16-gon profile along the spiral: the volume is the profile's area times the spiral's length.
  const tubeVolume = meshVolume(tube);
  const profile = 8 * 0.25 * 0.25 * Math.sin(2 * Math.PI / 16);
  expect(Math.abs(tubeVolume - profile * polylineLength(spiral)) / tubeVolume).toBeLessThan(0.01);

  // Boolean Cut: the block removes the part of the tube it contains, and nothing is left inside it.
  const cut = await first.triangles('cut', 'Mesh');
  const cutVolume = meshVolume(cut);
  const enclosed = tubeVertices.filter(p => inside(p, cutter));
  expect(enclosed.length).toBeGreaterThan(50);
  expect(cutVolume).toBeLessThan(tubeVolume * 0.95);
  expect(cutVolume).toBeGreaterThan(tubeVolume * 0.75);
  expect(unique(cut.flat()).filter(p => inside(p, cutter))).toEqual([]);
  const cutSidecar = await first.sidecar('cut', 'Mesh');
  expect(cutSidecar.mesh.materials).toContain('cut');
  expect(cutSidecar.mesh.uvMaps).toEqual(['UVMap']);

  // Scatter on Surface: every point lies on the cut mesh, none inside the cutter, and the count follows the density.
  const points = cloudPoints(await first.sidecar('scatter', 'Points'));
  expect(points.length).toBe(nodes.scatter.outputs[0].summary.pointCloud.count);
  for (const p of points) expect(distanceToMesh(p, cut)).toBeLessThan(1e-4);
  expect(points.filter(p => inside(p, cutter))).toEqual([]);
  const expected = 10 * area(cut);
  expect(Math.abs(points.length - expected) / expected).toBeLessThan(0.25);
  // Negative control: points moved off the surface by 5 cm are detected.
  expect(Math.max(...points.slice(0, 10).map(p => distanceToMesh([p[0], p[1] + 0.05, p[2] + 0.05], cut)))).toBeGreaterThan(1e-2);

  // Instance on Points: one instance per scattered point, in point order, at the point and at the requested scale, and
  // the realized mesh holds one 0.05-scale cutter block on every point.
  expect(nodes.blocks.request.values).toEqual({ Scale: 0.05, 'Align to Normal': false });
  expect(nodes.blocks.request.geometry.Points).toEqual({ glb: first.output('scatter', 'Points').glb.path, sidecar: first.output('scatter', 'Points').sidecar.path });
  const instances = glbInstances(await first.bytes(first.output('blocks', 'Instances').glb.path));
  expect(instances).toHaveLength(points.length);
  expect((await first.sidecar('blocks', 'Instances')).instances.count).toBe(points.length);
  expect(Math.max(...instances.map((instance, i) => distance(instance.translation, points[i]!)))).toBeLessThan(1e-6);
  for (const instance of instances) for (const s of instance.scale) expect(s).toBeCloseTo(0.05, 6);
  const realized = await first.triangles('blocks', 'Mesh');
  expect(realized).toHaveLength(12 * points.length);
  const realizedVertices = unique(realized.flat());
  expect(realizedVertices).toHaveLength(8 * points.length);
  expect(missingInstances(points, 0.05, realizedVertices)).toBe(0);
  // Negative controls: a block at another scale, and a point without an instance, are detected.
  expect(missingInstances(points.slice(0, 20), 0.06, realizedVertices)).toBe(20);
  expect(missingInstances([[points[0]![0] + 0.5, points[0]![1], points[0]![2]]], 0.05, realizedVertices)).toBe(1);

  // The viewer embeds exactly these files: the curve, its evaluated polyline and the points reach it intact.
  const html = await readFile(join(first.dir, 'explore.html'), 'utf8');
  const viewer = JSON.parse(/<script id="geometry-data" type="application\/json">(.*?)<\/script>/s.exec(html)![1]!);
  const shown = Object.fromEntries(viewer.nodes.map((entry: SavedStep) => [entry.id, entry]));
  expect(shown.spiral.outputs[0].sidecar).toEqual(JSON.parse(JSON.stringify(spiralSidecar)));
  expect(curvePolylines(shown.spiral.outputs[0].sidecar)[0]!.points).toEqual(JSON.parse(JSON.stringify(drawn.points)));
  expect(cloudPoints(shown.scatter.outputs.find((item: SavedOutput) => item.socket === 'Points').sidecar)).toEqual(points);
  expect(sha256(Buffer.from(shown.cut.outputs[0].glb, 'base64'))).toBe(first.output('cut', 'Mesh').glb.sha256);
  expect(shown.blocks).toMatchObject({ cache: 'miss', receipt: nodes.blocks.receipt.path });

  // The run is verified and offers each output's GLB, sidecar and receipts for download.
  const receipt = JSON.parse(await readFile(join(first.dir, 'workflow.receipt.json'), 'utf8'));
  for (const file of receipt.files) expect(sha256(await readFile(join(first.dir, file.path)))).toBe(file.sha256);
  const producerReceipt = JSON.parse((await first.bytes(nodes.scatter.receipt.path)).toString());
  expect(producerReceipt.schema).toBe('geometry-nodes-receipt-v1');
  expect(producerReceipt.cacheKey).toBe(nodes.scatter.cacheKey);
  expect(producerReceipt.identity.geometry.Surface.glb.sha256).toBe(first.output('cut', 'Mesh').glb.sha256);
  const { openProject } = await import('../projects/geometry/project.ts');
  const project = await openProject({ out, 'asset-tooling': assets, 'workflow-editor': editor, 'workflow-runner': runner }, studio);
  const completed = await project.completed(basename(first.dir));
  expect(completed!.viewer).toEndWith('/explore.html');
  const id = basename(first.dir);
  expect(completed!.assetOutputs!.find(item => item.key === 'scatter.points')).toEqual({ key: 'scatter.points',
    model: `/runs/${id}/outputs/05-scatter.points.glb`, sidecar: `/runs/${id}/outputs/05-scatter.points.geometry.json`,
    receipt: `/runs/${id}/outputs/05-scatter.geometry-nodes.receipt.json`, provenance: `/runs/${id}/outputs/05-scatter.generation.receipt.json` });
  const metrics = await project.metrics(id);
  expect(metrics['Blender runs']).toBe(5);
  expect(metrics['Scatter on Surface Points points']).toBe(points.length);
  // Tampering with an output is caught when the run is restored.
  const tampered = join(first.dir, 'outputs/05-scatter.points.geometry.json');
  const original = await readFile(tampered);
  await writeFile(tampered, '{}');
  await expect(project.completed(id)).rejects.toThrow(/Corrupt geometry run artifact/);
  await writeFile(tampered, original);
  expect((await project.completed(id))!.status).toBe('succeeded');
}, 300_000);

test('an identical bake reuses every node from the cache and reproduces the output digests', async () => {
  const result = await bake(saved);
  expect(result.code, result.stderr).toBe(0);
  expect(caches(result)).toEqual(['hit', 'hit', 'hit', 'hit', 'hit']);
  const again = await readRun(result.stdout);
  expect(again.digests).toEqual(first.digests);
  expect(again.manifest.nodes.map(entry => entry.cacheKey)).toEqual(first.manifest.nodes.map(entry => entry.cacheKey));
}, 300_000);

test('a cold replay in a fresh output directory reruns Blender and writes the same bytes, receipts included', async () => {
  const result = await bake(saved, { into: join(root, 'cold') });
  expect(result.code, result.stderr).toBe(0);
  expect(caches(result)).toEqual(['miss', 'miss', 'miss', 'miss', 'miss']);
  const cold = await readRun(result.stdout);
  expect(cold.digests).toEqual(first.digests);
  for (const id of ['spiral', 'tube', 'cut', 'scatter', 'blocks']) expect(cold.nodes[id].receipt.sha256).toBe(first.nodes[id].receipt.sha256);
}, 300_000);

test('a changed value reruns its node and everything downstream; unchanged upstream nodes are cache hits', async () => {
  const reseeded = structuredClone(saved);
  node(reseeded, 'scatter').data.seed = 4;
  const seed = await bake(reseeded);
  expect(seed.code, seed.stderr).toBe(0);
  expect(caches(seed)).toEqual(['hit', 'hit', 'hit', 'miss', 'miss']);
  const moved = await readRun(seed.stdout);
  expect(moved.digests['cut.Mesh.glb']).toBe(first.digests['cut.Mesh.glb']);
  const points = cloudPoints(await moved.sidecar('scatter', 'Points'));
  expect(points).not.toEqual(cloudPoints(await first.sidecar('scatter', 'Points')));
  const cut = await moved.triangles('cut', 'Mesh');
  for (const p of points) expect(distanceToMesh(p, cut)).toBeLessThan(1e-4);
  expect(glbInstances(await moved.bytes(moved.output('blocks', 'Instances').glb.path))).toHaveLength(points.length);

  const wider = structuredClone(saved);
  node(wider, 'spiral').data.end_radius = 2;
  const spiral = await bake(wider);
  expect(spiral.code, spiral.stderr).toBe(0);
  expect(caches(spiral)).toEqual(['miss', 'miss', 'miss', 'miss', 'miss']);
  const widened = await readRun(spiral.stdout);
  const curve = analyticSpiral(node(wider, 'spiral').data);
  expect(radiusError(unique((await widened.triangles('tube', 'Mesh')).flat()), curve, 0.25)).toBeLessThan(1e-4);
  // Negative control: the tube no longer follows the saved spiral.
  expect(radiusError(unique((await widened.triangles('tube', 'Mesh')).flat()), analyticSpiral(settingsOf(saved)), 0.25)).toBeGreaterThan(0.05);

  const thinner = structuredClone(saved);
  node(thinner, 'tube').data.radius = 0.2;
  const radius = await bake(thinner);
  expect(radius.code, radius.stderr).toBe(0);
  expect(caches(radius)).toEqual(['hit', 'miss', 'miss', 'miss', 'miss']);
  const thin = await readRun(radius.stdout);
  expect(radiusError(unique((await thin.triangles('tube', 'Mesh')).flat()), analyticSpiral(settingsOf(saved)), 0.2)).toBeLessThan(1e-4);
  const before = meshVolume(await first.triangles('tube', 'Mesh')), after = meshVolume(await thin.triangles('tube', 'Mesh'));
  // Volume scales with the profile's area: (0.2 / 0.25)² = 0.64.
  expect(after / before).toBeCloseTo(0.64, 2);
  expect(thin.digests['scatter.Points.sidecar']).not.toBe(first.digests['scatter.Points.sidecar']);
}, 300_000);
const settingsOf = (file: SavedFile) => node(file, 'spiral').data;

test('a value node connected to an input port supplies that input', async () => {
  const wired = structuredClone(saved);
  const template = templates.find(item => item.kind === 'geometry.value.int')!;
  wired.document.nodes.push({ id: 'seed', kind: template.kind, label: 'Shared seed', x: 700, y: 400, inputs: [], outputs: template.outputs, data: { value: 3 } });
  wired.document.edges.push({ id: 'seed-scatter', sourceNodeId: 'seed', sourcePortId: 'value', targetNodeId: 'scatter', targetPortId: 'seed' });
  node(wired, 'scatter').data.seed = 99;
  const result = await bake(wired);
  expect(result.code, result.stderr).toBe(0);
  // The connected 3 wins over the node's own 99: the same request as the saved graph, so a cache hit with its bytes.
  expect(cacheOf(result, 'Scatter on Surface (scatter)')).toBe('hit');
  const run = await readRun(result.stdout);
  expect(run.nodes.scatter.request.values.Seed).toBe(3);
  expect(run.digests['scatter.Points.sidecar']).toBe(first.digests['scatter.Points.sidecar']);
}, 300_000);

test('negative controls: geometry into a value port, a value into a geometry port and an out-of-range value fail before anything runs', async () => {
  const before = await runs(out);
  const intoValue = structuredClone(saved);
  intoValue.document.edges.push({ id: 'bad', sourceNodeId: 'tube', sourcePortId: 'mesh', targetNodeId: 'scatter', targetPortId: 'density' });
  const geometryIntoNumber = await bake(intoValue);
  expect(geometryIntoNumber.code).not.toBe(0);
  expect(geometryIntoNumber.stderr).toContain('Incompatible geometry connection: Curve to Mesh → Mesh (geometry · mesh) cannot feed Scatter on Surface → Density (float)');

  const intoGeometry = structuredClone(saved);
  const number = templates.find(item => item.kind === 'geometry.value.float')!;
  intoGeometry.document.nodes.push({ id: 'number', kind: number.kind, label: 'Number', x: 0, y: 500, inputs: [], outputs: number.outputs, data: { value: 1 } });
  intoGeometry.document.edges = intoGeometry.document.edges.filter(edge => edge.id !== 'cut-scatter');
  intoGeometry.document.edges.push({ id: 'bad', sourceNodeId: 'number', sourcePortId: 'value', targetNodeId: 'scatter', targetPortId: 'surface' });
  const numberIntoGeometry = await bake(intoGeometry);
  expect(numberIntoGeometry.code).not.toBe(0);
  expect(numberIntoGeometry.stderr).toContain('Number → Number (float) cannot feed Scatter on Surface → Surface (geometry · mesh)');

  const huge = structuredClone(saved);
  node(huge, 'tube').data.radius = 1000;
  const range = await bake(huge);
  expect(range.code).not.toBe(0);
  expect(range.stderr).toContain("Curve to Mesh (tube): Curve to Mesh: input 'Radius' is 1000, outside 0.001..100");
  expect(await runs(out)).toEqual(before);
  expect((await readdir(out)).filter(name => name.startsWith('.building-'))).toEqual([]);
}, 300_000);

test('negative controls: a mesh into a curve input and points into a mesh input are refused before Blender runs, and nothing is published', async () => {
  const before = await runs(out);
  const cache = await filesUnder(join(out, '.geometry-cache'));
  const extended = (id: string, kind: string, from: string, fromPort: string, toPort: string) => {
    const file = structuredClone(saved);
    addNode(file, id, kind);
    connect(file, 'wrong', from, fromPort, id, toPort);
    return file;
  };
  // The tube's mesh into another Curve to Mesh's Curve: Studio's typed ports refuse it.
  const meshIntoCurve = await bake(extended('sweep', 'geometry-nodes.group.curve-to-mesh', 'tube', 'mesh', 'curve'));
  expect(meshIntoCurve.code).not.toBe(0);
  expect(meshIntoCurve.stderr).toContain('Incompatible geometry connection: Curve to Mesh → Mesh (geometry · mesh) cannot feed sweep → Curve (geometry · curve)');
  // The cutter block (a mesh file on a starter's `any` port) into Curve: refused by the producer's accept rule.
  const starterIntoCurve = structuredClone(saved);
  Object.assign(starterIntoCurve.document.edges.find(edge => edge.id === 'spiral-tube')!, { sourceNodeId: 'cutter', sourcePortId: 'geometry' });
  const starter = await bake(starterIntoCurve);
  expect(starter.code).not.toBe(0);
  expect(starter.stderr).toContain('Incompatible geometry connection: Cutter block (cutter) → Geometry (Cutter block (mesh, 2.3 × 1.6 × 2 m): mesh) cannot feed Curve to Mesh (tube) → Curve (geometry · curve), which takes curve geometry.');
  // Points into another Boolean Cut's Mesh, and points as another scatter's Instance: points into mesh inputs.
  const pointsIntoMesh = await bake(extended('cut2', 'geometry-nodes.group.boolean-cut', 'scatter', 'points', 'mesh'));
  expect(pointsIntoMesh.code).not.toBe(0);
  expect(pointsIntoMesh.stderr).toContain('Incompatible geometry connection: Scatter on Surface → Points (geometry · points) cannot feed cut2 → Mesh (geometry · mesh)');
  const instanced = structuredClone(saved);
  addNode(instanced, 'again', 'geometry-nodes.group.scatter-on-surface', { density: 2 });
  connect(instanced, 'cut-again', 'cut', 'mesh', 'again', 'surface');
  connect(instanced, 'points-again', 'scatter', 'points', 'again', 'instance');
  const pointsAsInstance = await bake(instanced);
  expect(pointsAsInstance.code).not.toBe(0);
  expect(pointsAsInstance.stderr).toContain('Scatter on Surface → Points (geometry · points) cannot feed again → Instance (geometry · mesh)');
  for (const result of [meshIntoCurve, starter, pointsIntoMesh, pointsAsInstance]) {
    expect(result.stdout).toBe('');
    expect(result.events.some(event => /cache (hit|miss)|run with/.test(event))).toBe(false);
  }
  expect(await runs(out)).toEqual(before);
  expect((await readdir(out)).filter(name => name.startsWith('.building-'))).toEqual([]);
  expect(await filesUnder(join(out, '.geometry-cache'))).toEqual(cache);

  // The producer refuses the same mesh on its own, before Blender, with its message: it writes no output and adds
  // nothing to its cache beyond the library build it already had.
  const direct = join(root, 'direct'), directCache = join(root, 'direct-cache');
  await producer.listGeometryNodeGroups({ cacheDirectory: directCache });
  const built = await filesUnder(directCache);
  expect(built.length).toBeGreaterThan(0);
  await expect(producer.runGeometryNodeGroup({ schemaVersion: 1, group: 'Curve to Mesh', values: {}, geometry: { Curve: { glb: 'cutter-block.glb' } } },
    { outputDirectory: direct, baseDirectory: join(studio, 'projects/geometry/fixtures'), cacheDirectory: directCache }))
    .rejects.toThrow("Curve to Mesh: geometry 'Curve' expects curve geometry, but received a mesh (12 triangles)");
  expect(await filesUnder(direct)).toEqual([]);
  expect(await filesUnder(directCache)).toEqual(built);
}, 300_000);

test('Studio, its port types and the producer agree on which kind feeds which', async () => {
  const core = await import(join(editor, 'dist/core.js'));
  const { geometryKindAccepts, geometryKinds, geometryPortType } = catalogModule;
  expect(geometryKinds).toEqual([...producer.GEOMETRY_KINDS]);
  const nodes: object[] = [], edges: WorkflowEdge[] = [];
  for (const output of geometryKinds) {
    nodes.push({ id: `out-${output}`, kind: 'probe', label: output, x: 0, y: 0, inputs: [], outputs: [{ id: 'geometry', label: 'Geometry', type: geometryPortType(output, 'output') }], data: {} });
    for (const input of geometryKinds) {
      nodes.push({ id: `in-${output}-${input}`, kind: 'probe', label: input, x: 0, y: 0, outputs: [], data: {},
        inputs: [{ id: 'geometry', label: 'Geometry', type: geometryPortType(input, 'input') }] });
      edges.push({ id: `${output}-${input}`, sourceNodeId: `out-${output}`, sourcePortId: 'geometry', targetNodeId: `in-${output}-${input}`, targetPortId: 'geometry' });
    }
  }
  const refused = new Set(core.analyzeWorkflowEditorPortTypes({ nodes, edges }).filter((item: Mismatch) => item.type === 'incompatible-port-type').map((item: Mismatch) => item.edgeId));
  const table = edges.map(edge => {
    const [output, input] = edge.id.split('-') as [GeometryKind, GeometryKind];
    return [output, input, producer.geometryKindAccepts(input, output), geometryKindAccepts(input, output), !refused.has(edge.id)];
  });
  for (const row of table) expect(row.slice(3)).toEqual([row[2], row[2]]);
  // The rule refuses something: 11 of the 25 pairs of geometry kinds, and a material with any of the five, either way.
  expect(table.filter(row => !row[2]).length).toBe(21);
}, 60_000);

test('points reach a curve through Points to Curve; Curve to Mesh sweeps the NURBS Blender evaluated, which the viewer draws', async () => {
  const chained = structuredClone(saved);
  addNode(chained, 'path', 'geometry-nodes.group.points-to-curve', { smooth: true, resolution: 4 });
  addNode(chained, 'sweep', 'geometry-nodes.group.curve-to-mesh', { radius: 0.02, resolution: 6 });
  connect(chained, 'points-path', 'scatter', 'points', 'path', 'points');
  connect(chained, 'path-sweep', 'path', 'curve', 'sweep', 'curve');
  const result = await bake(chained);
  expect(result.code, result.stderr).toBe(0);
  const points = cloudPoints(await first.sidecar('scatter', 'Points'));
  expect(result.events).toContain(`Points to Curve (path): run with Points ← point cloud: ${points.length} points`);
  const run = await readRun(result.stdout);
  const curve = await run.sidecar('path', 'Curve');
  expect(curve.schema).toBe('geometry-nodes-sidecar-v2');
  expect(curve.curves.types).toEqual(['NURBS']);
  // The NURBS uses the points as control points, in point order.
  const controls = Array.from({ length: curve.curves.pointCount }, (_, i) => curve.curves.positions.slice(3 * i, 3 * i + 3));
  expect(controls).toHaveLength(points.length);
  expect(Math.max(...controls.map((p, i) => distance(p, points[i]!)))).toBeLessThan(1e-6);
  // The viewer draws the evaluated curve: order 4 with endpoint knots, 4 points per segment, from the first point to the last.
  const [drawn] = curvePolylines(curve) as [Polyline];
  expect(drawn.evaluated).toBe(true);
  expect(drawn.points).toHaveLength(4 * (points.length - 4 + 1) + 1);
  expect(distance(drawn.points[0]!, points[0]!)).toBeLessThan(1e-5);
  expect(distance(drawn.points.at(-1)!, points.at(-1)!)).toBeLessThan(1e-5);
  // Curve to Mesh puts a ring of 6 vertices on each evaluated point: every vertex is within the radius of the drawn
  // polyline. Negative control: the control polygon (what a v1 reading draws for a NURBS) is not what was swept.
  const swept = unique((await run.triangles('sweep', 'Mesh')).flat());
  expect(swept).toHaveLength(6 * drawn.points.length);
  const nearest = (v: Vec3, line: readonly Vec3[]) => Math.min(...line.map(p => distance(v, p)));
  expect(Math.max(...swept.map(v => nearest(v, drawn.points)))).toBeLessThan(0.02 + 1e-4);
  expect(Math.max(...swept.map(v => nearest(v, controls)))).toBeGreaterThan(0.05);
  const html = await readFile(join(run.dir, 'explore.html'), 'utf8');
  const viewer = JSON.parse(/<script id="geometry-data" type="application\/json">(.*?)<\/script>/s.exec(html)![1]!);
  expect(curvePolylines(viewer.nodes.find((entry: SavedStep) => entry.id === 'path').outputs[0].sidecar)[0]!.points).toEqual(drawn.points);
}, 300_000);

test('a graph saved before geometry ports had kinds runs after its ports are typed, with notices and no interface change', async () => {
  const result = await bake(untyped);
  expect(result.code, result.stderr).toBe(0);
  const typed = result.events.filter(event => event.includes('saved before geometry ports had kinds'));
  expect(typed.map(event => event.split(':')[1]!.trim())).toEqual(['Arch curve (arch)', 'Curve to Mesh (tube)', 'Cutter block (cutter)', 'Boolean Cut (cut)', 'Scatter on Surface (scatter)']);
  expect(result.events.filter(event => event.includes('interface changed'))).toEqual([]);
  expect(result.events.filter(event => event.includes("The group's interface is unchanged"))).toHaveLength(3);
  const run = await readRun(result.stdout);
  expect(run.manifest.notices).toEqual(result.events.filter(event => event.startsWith('Library: ')).map(event => event.slice('Library: '.length)));
  // The published graph carries the typed ports.
  const published: SavedFile = JSON.parse(await readFile(join(run.dir, 'workflow.json'), 'utf8'));
  expect(published.document.nodes.find(item => item.id === 'tube')!.inputs[0]!.badge).toBe('geometry · curve');
  // The arch, a committed v1 sidecar, still reaches Curve to Mesh and the viewer.
  const [arch] = curvePolylines(archSidecar) as [Polyline];
  expect(radiusError(unique((await run.triangles('tube', 'Mesh')).flat()), arch.points, 0.25)).toBeLessThan(1e-4);
  expect(await run.sidecar('arch', 'Geometry')).toEqual(archSidecar);

  // The old graph that wired the cutter block into Curve is now refused, where it used to run and sweep nothing.
  const before = await runs(out);
  const wrong = structuredClone(untyped);
  wrong.document.edges.find(edge => edge.id === 'arch-tube')!.sourceNodeId = 'cutter';
  const refused = await bake(wrong);
  expect(refused.code).not.toBe(0);
  expect(refused.stderr).toContain('Incompatible geometry connection: Cutter block (cutter) → Geometry (Cutter block (mesh, 2.3 × 1.6 × 2 m): mesh) cannot feed Curve to Mesh (tube) → Curve (geometry · curve)');
  expect(await runs(out)).toEqual(before);
}, 300_000);

test('a drifted library: added, removed, retyped and re-kinded sockets fail clearly with the saved values; an unsupported group is reported', async () => {
  const drifted = await libraryCopy('drifted', 'starter.py', [
    ['    c.socket(tree, "Fill Caps", "INPUT", "NodeSocketBool", "Close the ends of open splines.", False)\n',
      '    c.socket(tree, "Fill Caps", "INPUT", "NodeSocketBool", "Close the ends of open splines.", False)\n    c.socket(tree, "Twist", "INPUT", "NodeSocketFloat", "Twist along the curve (unused).", 0.0)\n'],
    ['c.socket(tree, "Hole Tolerant", "INPUT", "NodeSocketBool", "Tolerate meshes that are not closed, more slowly.", False)',
      'c.socket(tree, "Hole Tolerant", "INPUT", "NodeSocketInt", "Tolerate meshes that are not closed, more slowly.", 0, 0, 1)'],
    ['c.socket(tree, "Density"', 'c.socket(tree, "Point Density"'], ['group_in.outputs["Density"]', 'group_in.outputs["Point Density"]'],
    ['INSTANCE_ON_POINTS: {"inputs": {"Points": "points", "Instance": "mesh"}', 'INSTANCE_ON_POINTS: {"inputs": {"Points": "points", "Instance": "any"}'],
    ['GROUPS = (SCATTER_ON_SURFACE, CURVE_TO_MESH, BOOLEAN_CUT, SPIRAL, POINTS_TO_CURVE, INSTANCE_ON_POINTS)',
      'GROUPS = (SCATTER_ON_SURFACE, CURVE_TO_MESH, BOOLEAN_CUT, SPIRAL, POINTS_TO_CURVE, INSTANCE_ON_POINTS, "Paint")'],
    ['GEOMETRY_KINDS = {\n', 'GEOMETRY_KINDS = {\n    "Paint": {"inputs": {"Geometry": "any"}, "outputs": {"Geometry": "any"}},\n'],
    ['def build(core):', 'def build_paint():\n    tree = c.tree("Paint", "Take an object, which no edge can carry.")\n' +
      '    c.socket(tree, "Geometry", "INPUT", "NodeSocketGeometry", "The geometry to paint.")\n' +
      '    c.socket(tree, "Finish", "INPUT", "NodeSocketObject", "The object to take.")\n' +
      '    c.socket(tree, "Geometry", "OUTPUT", "NodeSocketGeometry", "The painted geometry.")\n' +
      '    group_in = c.node(tree, "NodeGroupInput", (-300, 0))\n    group_out = c.node(tree, "NodeGroupOutput", (300, 0))\n' +
      '    c.link(tree, group_in.outputs["Geometry"], group_out.inputs["Geometry"])\n    return tree\n\n\ndef build(core):'],
    ['        build_instance_on_points(),\n    )}', '        build_instance_on_points(), build_paint(),\n    )}'],
  ]);
  const into = join(root, 'drifted-out');
  const result = await bake(saved, { into, assetTooling: drifted });
  expect(result.code).not.toBe(0);
  expect(result.stdout).toBe('');
  expect(result.stderr).toContain("Curve to Mesh (tube): the library group's interface changed since this graph was saved: input 'Twist' (float, default 0) was added.");
  expect(result.stderr).toContain("Boolean Cut (cut): the library group's interface changed since this graph was saved: input 'Hole Tolerant' changed from boolean to integer (saved value false kept in the file).");
  expect(result.stderr).toContain("Scatter on Surface (scatter): the library group's interface changed since this graph was saved: input 'Density' (float) was removed (saved value 10 kept in the file); input 'Point Density' (float, default 10) was added.");
  expect(result.stderr).toContain("Instance on Points (blocks): the library group's interface changed since this graph was saved: input 'Instance' changed from geometry · mesh to geometry · any.");
  expect(await runs(into)).toEqual([]);

  const { openProject } = await import('../projects/geometry/project.ts');
  const project = await openProject({ out: into, 'asset-tooling': drifted, 'workflow-editor': editor, 'workflow-runner': runner }, studio);
  // The real listing marks Paint unsupported (its OBJECT socket); Studio leaves it out of the palette and says why.
  expect(project.catalog.templates.map(item => item.label)).not.toContain('Paint');
  expect(project.catalog.unsupported.map(item => item.name)).toEqual(['Paint']);
  expect(project.notices).toEqual([expect.stringContaining("Paint: input socket 'Finish' has unsupported type OBJECT")]);
  const paint = structuredClone(saved);
  paint.document.nodes.push({ id: 'paint', kind: 'geometry-nodes.group.paint', label: 'Paint', x: 0, y: 0, inputs: [], outputs: [], data: { finish: 'stone' } });
  expect(() => project.compile(JSON.stringify(paint))).toThrow("Paint (paint): the library group can no longer run in Studio: Paint: input socket 'Finish' has unsupported type OBJECT");
  expect(() => project.compile(JSON.stringify(paint))).toThrow('Its saved settings are kept in the file: finish = "stone".');
  // The producer refuses to run it too.
  const { runGeometryNodeGroup } = await import(join(drifted, 'src/geometry-nodes.ts'));
  await expect(runGeometryNodeGroup({ schemaVersion: 1, group: 'Paint', values: {}, geometry: {} }, { outputDirectory: join(root, 'paint'), cacheDirectory: join(into, '.geometry-cache') }))
    .rejects.toThrow(/unsupported type OBJECT/);
}, 300_000);

test('a library edit that keeps every interface runs, reports the digest change per node and reproduces the geometry', async () => {
  const edited = await libraryCopy('edited', 'core.py', [['LIBRARY_VERSION = 1\n', 'LIBRARY_VERSION = 1\n# An edit that changes no interface (procgen-studio#7 integration test).\n']]);
  const into = join(root, 'edited-out');
  const result = await bake(saved, { into, assetTooling: edited });
  expect(result.code, result.stderr).toBe(0);
  const notices = result.events.filter(event => event.startsWith('Library: '));
  expect(notices).toHaveLength(5);
  for (const notice of notices) expect(notice).toMatch(/saved against asset-tooling\.geometry-nodes v1 \([0-9a-f]{12}\); the library is now asset-tooling\.geometry-nodes v1 \([0-9a-f]{12}\)\. The group's interface is unchanged, but its geometry may differ\.$/);
  const run = await readRun(result.stdout);
  expect(run.manifest.notices).toEqual(notices.map(notice => notice.slice('Library: '.length)));
  expect(run.manifest.library.sha256).not.toBe(first.manifest.library.sha256);
  // Another library digest is another cache key, so Blender reran; the geometry is the same bytes.
  expect(caches(result)).toEqual(['miss', 'miss', 'miss', 'miss', 'miss']);
  expect(run.digests).toEqual(first.digests);
}, 300_000);
