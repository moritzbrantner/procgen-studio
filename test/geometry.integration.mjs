// Real integration: the saved Geometry workflow through `bun src/cli.mjs bake`, the project adapter, Asset Tooling's
// Geometry Nodes operations and the pinned Blender. Run it explicitly; it is not part of `bun test ./test`:
//
//   GEOMETRY_ASSET_TOOLING=/abs/asset-tooling ASSET_TOOLING_BLENDER=/abs/blender-5.3.0/blender BLENDER_TESTS=1 \
//     bun test ./test/geometry.integration.mjs
//
// Missing prerequisites fail the file; nothing here is skipped. Geometry is measured with test/geometry-glb.mjs, which
// shares no code with the producer or the viewer.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { bounds, distanceToMesh, glbTriangles, meshVolume } from './geometry-glb.mjs';
import { cloudPoints, curvePolylines } from '../projects/geometry/sidecar.mjs';

const studio = resolve(import.meta.dir, '..');
const workspace = resolve(studio, '..');
const assets = resolve(process.env.GEOMETRY_ASSET_TOOLING ?? join(workspace, 'asset-tooling'));
const editor = resolve(process.env.WORKFLOW_EDITOR_TEST_DIR ?? join(workspace, 'workflow-editor'));
const runner = resolve(process.env.WORKFLOW_RUNNER_TEST_DIR ?? join(workspace, 'workflow-runner'));
const blender = process.env.ASSET_TOOLING_BLENDER;

const missing = [
  [join(assets, 'src/geometry-nodes.ts'), 'Asset Tooling with Geometry Nodes groups, moritzbrantner/asset-tooling#1103 (GEOMETRY_ASSET_TOOLING)'],
  [join(editor, 'dist/persistence.js'), 'a built Workflow Editor (WORKFLOW_EDITOR_TEST_DIR)'],
  [join(runner, 'dist/index.js'), 'a built Workflow Runner (WORKFLOW_RUNNER_TEST_DIR)'],
].filter(([path]) => !existsSync(path)).map(([path, what]) => `${what}: ${path} is missing`);
if (!blender || !existsSync(blender)) missing.push(`the pinned Blender (ASSET_TOOLING_BLENDER): ${blender ?? 'unset'}; see adapters/blender/release.json in Asset Tooling`);
if (missing.length) throw new Error('Geometry integration prerequisites are missing:\n- ' + missing.join('\n- '));

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const saved = JSON.parse(await readFile(join(studio, 'projects/geometry/workflow.json'), 'utf8'));
const archSidecar = JSON.parse(await readFile(join(studio, 'projects/geometry/fixtures/arch-curve.geometry.json'), 'utf8'));
const cutter = { min: [0.2, 0.9, -1], max: [2.5, 2.5, 1] };
const node = (file, id) => file.document.nodes.find(item => item.id === id);
let root, out;

async function bake(file, { into = out, assetTooling = assets } = {}) {
  const path = join(root, `workflow-${crypto.randomUUID()}.json`);
  await writeFile(path, JSON.stringify(file, null, 2));
  const child = Bun.spawn([process.execPath, 'src/cli.mjs', 'bake', '--project', 'projects/geometry/project.mjs', '--workflow', path,
    '--asset-tooling', assetTooling, '--workflow-editor', editor, '--workflow-runner', runner, '--out', into],
  { cwd: studio, stdout: 'pipe', stderr: 'pipe' });
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  return { code, stdout: stdout.trim(), stderr: stderr.trim(), events: stderr.trim().split('\n') };
}

async function readRun(dir) {
  const manifest = JSON.parse(await readFile(join(dir, 'geometry.json'), 'utf8'));
  const nodes = Object.fromEntries(manifest.nodes.map(entry => [entry.id, entry]));
  const bytes = path => readFile(join(dir, path));
  const output = (id, socket) => nodes[id].outputs.find(item => item.socket === socket);
  const triangles = async (id, socket) => glbTriangles(await bytes(output(id, socket).glb.path));
  const sidecar = async (id, socket) => JSON.parse(await readFile(join(dir, output(id, socket).sidecar.path), 'utf8'));
  const digests = Object.fromEntries(manifest.nodes.filter(entry => entry.group).flatMap(entry =>
    entry.outputs.flatMap(item => [[`${entry.id}.${item.socket}.glb`, item.glb.sha256], [`${entry.id}.${item.socket}.sidecar`, item.sidecar.sha256]])));
  return { dir, manifest, nodes, bytes, output, triangles, sidecar, digests };
}

const cacheOf = (result, label) => {
  const line = result.events.find(event => event.startsWith(label + ':') && /cache (hit|miss)/.test(event));
  return /cache (hit|miss)/.exec(line ?? '')?.[1];
};
const runs = async dir => existsSync(join(dir, 'runs')) ? (await readdir(join(dir, 'runs'))).sort() : [];
const unique = points => [...new Map(points.map(p => [p.join(','), p])).values()];
const inside = (p, box, inset = 1e-4) => p.every((v, i) => v > box.min[i] + inset && v < box.max[i] - inset);
const area = triangles => triangles.reduce((sum, [a, b, c]) => {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  return sum + Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
}, 0);
const polylineLength = points => points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - points[i][0], p[1] - points[i][1], p[2] - points[i][2]), 0);
/** The largest difference between each tube vertex's distance to the nearest evaluated curve point and the radius. */
function radiusError(vertices, curve, radius) {
  return vertices.reduce((worst, v) => {
    const d = Math.min(...curve.map(p => Math.hypot(v[0] - p[0], v[1] - p[1], v[2] - p[2])));
    return Math.max(worst, Math.abs(d - radius));
  }, 0);
}

async function libraryCopy(name, edit) {
  const copy = join(root, name);
  await mkdir(copy);
  for (const entry of ['src', 'adapters', 'schemas', 'package.json', 'bunfig.toml', 'tsconfig.json']) {
    if (existsSync(join(assets, entry))) await cp(join(assets, entry), join(copy, entry), { recursive: true });
  }
  await symlink(join(assets, 'node_modules'), join(copy, 'node_modules'));
  const library = join(copy, 'adapters/blender/geometry_nodes_library.py');
  let text = await readFile(library, 'utf8');
  for (const [from, to] of edit) {
    expect(text.includes(from), `the library still contains ${from}`).toBe(true);
    text = text.replace(from, to);
  }
  await writeFile(library, text);
  return copy;
}

let first;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'procgen-geometry-'));
  out = join(root, 'out');
});
afterAll(async () => { if (root && !process.env.GEOMETRY_KEEP_OUTPUT) await rm(root, { recursive: true, force: true }); });

test('the starter workflow chains a curve, Curve to Mesh, Boolean Cut and Scatter on Surface through the real producer', async () => {
  const result = await bake(saved);
  expect(result.code, result.stderr).toBe(0);
  for (const label of ['Curve to Mesh (tube)', 'Boolean Cut (cut)', 'Scatter on Surface (scatter)']) expect(cacheOf(result, label)).toBe('miss');
  first = await readRun(result.stdout);
  const { manifest, nodes } = first;
  expect(manifest.blenderVersion).toBe('5.3.0');
  expect(manifest.library.id).toBe('asset-tooling.geometry-nodes');
  expect(manifest.producer.checkout).toBe(assets);
  expect(manifest.nodes.map(entry => entry.id)).toEqual(['arch', 'tube', 'cutter', 'cut', 'scatter']);

  // The curve reaches Curve to Mesh intact: the run keeps the committed sidecar byte for byte.
  expect(await first.sidecar('arch', 'Geometry')).toEqual(archSidecar);
  expect(nodes.tube.request.geometry.Curve).toEqual({ glb: first.output('arch', 'Geometry').glb.path, sidecar: first.output('arch', 'Geometry').sidecar.path });
  expect(nodes.tube.request.values).toEqual({ Radius: 0.25, Resolution: 16, 'Fill Caps': true });

  // Curve to Mesh: every tube vertex lies the requested radius from the curve Blender evaluated (the viewer's polyline).
  const [arch] = curvePolylines(archSidecar);
  const tube = await first.triangles('tube', 'Mesh');
  const tubeVertices = unique(tube.flat());
  expect(tubeVertices).toHaveLength(73 * 16);
  expect(radiusError(tubeVertices, arch.points, 0.25)).toBeLessThan(1e-4);
  // Negative control: the same check fails for a radius the node did not ask for.
  expect(radiusError(tubeVertices, arch.points, 0.3)).toBeGreaterThan(0.04);
  // A closed tube of a 16-gon profile along the curve: the volume is the profile's area times the curve's length.
  const tubeVolume = meshVolume(tube);
  const profile = 8 * 0.25 * 0.25 * Math.sin(2 * Math.PI / 16);
  expect(Math.abs(tubeVolume - profile * polylineLength(arch.points)) / tubeVolume).toBeLessThan(0.01);

  // Boolean Cut: smaller than its input, nothing left inside the cutter, though the tube ran through it.
  const cut = await first.triangles('cut', 'Mesh');
  const cutVolume = meshVolume(cut);
  expect(cutVolume).toBeLessThan(tubeVolume * 0.9);
  expect(cutVolume).toBeGreaterThan(tubeVolume * 0.5);
  expect(tubeVertices.filter(p => inside(p, cutter)).length).toBeGreaterThan(100);
  expect(unique(cut.flat()).filter(p => inside(p, cutter))).toEqual([]);
  const cutSidecar = await first.sidecar('cut', 'Mesh');
  expect(cutSidecar.mesh.materials).toContain('cut');
  expect(cutSidecar.mesh.uvMaps).toEqual(['UVMap']);

  // Scatter on Surface: every point lies on the cut mesh, some on the cut faces (so not on the uncut tube), none inside
  // the cutter, and the count follows the density over the cut mesh's area.
  const points = cloudPoints(await first.sidecar('scatter', 'Points'));
  expect(points.length).toBe(nodes.scatter.outputs[0].summary.pointCloud.count);
  for (const p of points) expect(distanceToMesh(p, cut)).toBeLessThan(1e-4);
  expect(points.filter(p => distanceToMesh(p, tube) > 1e-3).length).toBeGreaterThan(0);
  expect(points.filter(p => inside(p, cutter))).toEqual([]);
  const expected = 40 * area(cut);
  expect(Math.abs(points.length - expected) / expected).toBeLessThan(0.25);
  // Negative control: points moved off the surface by 5 cm are detected.
  expect(Math.max(...points.slice(0, 10).map(p => distanceToMesh([p[0], p[1] + 0.05, p[2] + 0.05], cut)))).toBeGreaterThan(1e-2);
  const normals = (await first.sidecar('scatter', 'Points')).pointCloud.attributes.find(item => item.name === 'surface_normal');
  expect(normals.data).toHaveLength(points.length * 3);

  // The viewer embeds exactly these files: the curve and the points reach it intact.
  const html = await readFile(join(first.dir, 'explore.html'), 'utf8');
  const viewer = JSON.parse(/<script id="geometry-data" type="application\/json">(.*?)<\/script>/s.exec(html)[1]);
  const shown = Object.fromEntries(viewer.nodes.map(entry => [entry.id, entry]));
  expect(shown.arch.outputs[0].sidecar).toEqual(archSidecar);
  expect(curvePolylines(shown.arch.outputs[0].sidecar)[0].points).toEqual(arch.points);
  expect(cloudPoints(shown.scatter.outputs.find(item => item.socket === 'Points').sidecar)).toEqual(points);
  expect(sha256(Buffer.from(shown.cut.outputs[0].glb, 'base64'))).toBe(first.output('cut', 'Mesh').glb.sha256);
  expect(shown.scatter).toMatchObject({ cache: 'miss', receipt: nodes.scatter.receipt.path });

  // The run is verified and offers each output's GLB, sidecar and receipts for download.
  const receipt = JSON.parse(await readFile(join(first.dir, 'workflow.receipt.json'), 'utf8'));
  for (const file of receipt.files) expect(sha256(await readFile(join(first.dir, file.path)))).toBe(file.sha256);
  const producerReceipt = JSON.parse(await first.bytes(nodes.scatter.receipt.path));
  expect(producerReceipt.schema).toBe('geometry-nodes-receipt-v1');
  expect(producerReceipt.cacheKey).toBe(nodes.scatter.cacheKey);
  expect(producerReceipt.identity.geometry.Surface.glb.sha256).toBe(first.output('cut', 'Mesh').glb.sha256);
  const { openProject } = await import('../projects/geometry/project.mjs');
  const project = await openProject({ out, 'asset-tooling': assets, 'workflow-editor': editor, 'workflow-runner': runner }, studio);
  const completed = await project.completed(basename(first.dir));
  expect(completed.viewer).toEndWith('/explore.html');
  const id = basename(first.dir);
  expect(completed.assetOutputs.find(item => item.key === 'scatter.points')).toEqual({ key: 'scatter.points',
    model: `/runs/${id}/outputs/05-scatter.points.glb`, sidecar: `/runs/${id}/outputs/05-scatter.points.geometry.json`,
    receipt: `/runs/${id}/outputs/05-scatter.geometry-nodes.receipt.json`, provenance: `/runs/${id}/outputs/05-scatter.generation.receipt.json` });
  const metrics = await project.metrics(id);
  expect(metrics['Blender runs']).toBe(3);
  expect(metrics['Scatter on Surface Points points']).toBe(points.length);
  // Tampering with an output is caught when the run is restored.
  const tampered = join(first.dir, 'outputs/05-scatter.points.geometry.json');
  const original = await readFile(tampered);
  await writeFile(tampered, '{}');
  await expect(project.completed(id)).rejects.toThrow(/Corrupt geometry run artifact/);
  await writeFile(tampered, original);
  expect((await project.completed(id)).status).toBe('succeeded');
}, 300_000);

test('an identical bake reuses every node from the cache and reproduces the output digests', async () => {
  const result = await bake(saved);
  expect(result.code, result.stderr).toBe(0);
  for (const label of ['Curve to Mesh (tube)', 'Boolean Cut (cut)', 'Scatter on Surface (scatter)']) expect(cacheOf(result, label)).toBe('hit');
  const again = await readRun(result.stdout);
  expect(again.digests).toEqual(first.digests);
  expect(again.manifest.nodes.map(entry => entry.cacheKey)).toEqual(first.manifest.nodes.map(entry => entry.cacheKey));
}, 300_000);

test('a cold replay in a fresh output directory reruns Blender and writes the same bytes, receipts included', async () => {
  const result = await bake(saved, { into: join(root, 'cold') });
  expect(result.code, result.stderr).toBe(0);
  for (const label of ['Curve to Mesh (tube)', 'Boolean Cut (cut)', 'Scatter on Surface (scatter)']) expect(cacheOf(result, label)).toBe('miss');
  const cold = await readRun(result.stdout);
  expect(cold.digests).toEqual(first.digests);
  for (const id of ['tube', 'cut', 'scatter']) expect(cold.nodes[id].receipt.sha256).toBe(first.nodes[id].receipt.sha256);
}, 300_000);

test('a changed value reruns its node and everything downstream; unchanged upstream nodes are cache hits', async () => {
  const reseeded = structuredClone(saved);
  node(reseeded, 'scatter').data.seed = 4;
  const seed = await bake(reseeded);
  expect(seed.code, seed.stderr).toBe(0);
  expect([cacheOf(seed, 'Curve to Mesh (tube)'), cacheOf(seed, 'Boolean Cut (cut)'), cacheOf(seed, 'Scatter on Surface (scatter)')]).toEqual(['hit', 'hit', 'miss']);
  const moved = await readRun(seed.stdout);
  expect(moved.digests['cut.Mesh.glb']).toBe(first.digests['cut.Mesh.glb']);
  const points = cloudPoints(await moved.sidecar('scatter', 'Points'));
  expect(points).not.toEqual(cloudPoints(await first.sidecar('scatter', 'Points')));
  const cut = await moved.triangles('cut', 'Mesh');
  for (const p of points) expect(distanceToMesh(p, cut)).toBeLessThan(1e-4);

  const thinner = structuredClone(saved);
  node(thinner, 'tube').data.radius = 0.2;
  const radius = await bake(thinner);
  expect(radius.code, radius.stderr).toBe(0);
  expect([cacheOf(radius, 'Curve to Mesh (tube)'), cacheOf(radius, 'Boolean Cut (cut)'), cacheOf(radius, 'Scatter on Surface (scatter)')]).toEqual(['miss', 'miss', 'miss']);
  const thin = await readRun(radius.stdout);
  const [arch] = curvePolylines(archSidecar);
  expect(radiusError(unique((await thin.triangles('tube', 'Mesh')).flat()), arch.points, 0.2)).toBeLessThan(1e-4);
  const before = meshVolume(await first.triangles('cut', 'Mesh')), after = meshVolume(await thin.triangles('cut', 'Mesh'));
  // Volume scales with the profile's area: (0.2 / 0.25)² = 0.64.
  expect(after / before).toBeCloseTo(0.64, 1);
  expect(thin.digests['scatter.Points.sidecar']).not.toBe(first.digests['scatter.Points.sidecar']);
}, 300_000);

test('a value node connected to an input port supplies that input', async () => {
  const wired = structuredClone(saved);
  const integer = (await import('../projects/geometry/catalog.mjs'));
  const listing = JSON.parse(await readFile(join(studio, 'projects/geometry/listing-fixture.json'), 'utf8'));
  const template = integer.createGeometryCatalog(listing).templates.find(item => item.kind === 'geometry.value.int');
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
  expect(geometryIntoNumber.stderr).toContain('Incompatible geometry connection: Curve to Mesh → Mesh (geometry) cannot feed Scatter on Surface → Density (float)');

  const intoGeometry = structuredClone(saved);
  const { createGeometryCatalog } = await import('../projects/geometry/catalog.mjs');
  const listing = JSON.parse(await readFile(join(studio, 'projects/geometry/listing-fixture.json'), 'utf8'));
  const number = createGeometryCatalog(listing).templates.find(item => item.kind === 'geometry.value.float');
  intoGeometry.document.nodes.push({ id: 'number', kind: number.kind, label: 'Number', x: 0, y: 500, inputs: [], outputs: number.outputs, data: { value: 1 } });
  intoGeometry.document.edges = intoGeometry.document.edges.filter(edge => edge.id !== 'cut-scatter');
  intoGeometry.document.edges.push({ id: 'bad', sourceNodeId: 'number', sourcePortId: 'value', targetNodeId: 'scatter', targetPortId: 'surface' });
  const numberIntoGeometry = await bake(intoGeometry);
  expect(numberIntoGeometry.code).not.toBe(0);
  expect(numberIntoGeometry.stderr).toContain('Number → Number (float) cannot feed Scatter on Surface → Surface (geometry)');

  const huge = structuredClone(saved);
  node(huge, 'tube').data.radius = 1000;
  const range = await bake(huge);
  expect(range.code).not.toBe(0);
  expect(range.stderr).toContain("Curve to Mesh (tube): Curve to Mesh: input 'Radius' is 1000, outside 0.001..100");
  expect(await runs(out)).toEqual(before);
  expect((await readdir(out)).filter(name => name.startsWith('.building-'))).toEqual([]);
}, 300_000);

test('finding: a mesh connected to Curve to Mesh\'s Curve input is not rejected by the producer; the run events say what arrived', async () => {
  // Geometry sockets carry any component, so the interface cannot tell Studio that Curve expects curves, and Asset
  // Tooling runs the group: Blender's Curve to Mesh passes the mesh through. The events name what each input received.
  const wrong = structuredClone(saved);
  wrong.document.edges.find(edge => edge.id === 'arch-tube').sourceNodeId = 'cutter';
  const result = await bake(wrong);
  expect(result.code, result.stderr).toBe(0);
  expect(result.events).toContain('Curve to Mesh (tube): run with Curve ← mesh (GLB)');
  const run = await readRun(result.stdout);
  expect(run.nodes.tube.outputs[0].summary).toEqual({ mesh: { points: 8, faces: 12, triangles: 12 }, instances: null, pointCloud: null, curves: null });
}, 300_000);

test('a point cloud crosses an edge into the next group with its sidecar; points instanced on points fail with the producer\'s diagnostic', async () => {
  const { createGeometryCatalog } = await import('../projects/geometry/catalog.mjs');
  const listing = JSON.parse(await readFile(join(studio, 'projects/geometry/listing-fixture.json'), 'utf8'));
  const templates = createGeometryCatalog(listing).templates;
  const add = (file, id, kind, data = {}) => {
    const template = templates.find(item => item.kind === kind);
    file.document.nodes.push({ id, kind, label: id, x: 1400, y: 80, inputs: template.inputs, outputs: template.outputs, data: { ...template.data, ...data } });
  };
  // The starter library has no group that turns points into new geometry, so Curve to Mesh receives the points and
  // sweeps nothing. The producer's identity records the delivered sidecar's digest, so the points did cross the edge.
  const chained = structuredClone(saved);
  add(chained, 'sweep', 'geometry-nodes.group.curve-to-mesh');
  chained.document.edges.push({ id: 'points-sweep', sourceNodeId: 'scatter', sourcePortId: 'points', targetNodeId: 'sweep', targetPortId: 'curve' });
  const result = await bake(chained);
  expect(result.code, result.stderr).toBe(0);
  const points = first.nodes.scatter.outputs.find(item => item.socket === 'Points');
  expect(result.events).toContain(`Curve to Mesh (sweep): run with Curve ← point cloud: ${points.summary.pointCloud.count} points`);
  const run = await readRun(result.stdout);
  const receipt = JSON.parse(await run.bytes(run.nodes.sweep.receipt.path));
  expect(receipt.identity.geometry.Curve.sidecar).toEqual({ sha256: points.sidecar.sha256, byteLength: points.sidecar.byteLength });
  expect(run.nodes.sweep.outputs[0].summary).toEqual({ mesh: null, instances: null, pointCloud: null, curves: null });

  // Points as the Instance of another scatter: instances of a point cloud cannot travel, and the run says so.
  const before = await runs(out);
  const instanced = structuredClone(saved);
  add(instanced, 'again', 'geometry-nodes.group.scatter-on-surface', { density: 2 });
  instanced.document.edges.push({ id: 'cut-again', sourceNodeId: 'cut', sourcePortId: 'mesh', targetNodeId: 'again', targetPortId: 'surface' },
    { id: 'points-again', sourceNodeId: 'scatter', sourcePortId: 'points', targetNodeId: 'again', targetPortId: 'instance' });
  const refused = await bake(instanced);
  expect(refused.code).not.toBe(0);
  expect(refused.stderr).toContain("running 'Scatter on Surface': output 'Instances': instance reference 0 holds a point cloud, curves or volume; realize those instances in the group");
  expect(await runs(out)).toEqual(before);
}, 300_000);

test('a drifted library: added, removed and retyped sockets fail clearly with the saved values; an unsupported group is reported', async () => {
  const drifted = await libraryCopy('drifted', [
    ['    _socket(tree, "Fill Caps", "INPUT", "NodeSocketBool", "Close the ends of open splines.", False)\n',
      '    _socket(tree, "Fill Caps", "INPUT", "NodeSocketBool", "Close the ends of open splines.", False)\n    _socket(tree, "Twist", "INPUT", "NodeSocketFloat", "Twist along the curve (unused).", 0.0)\n'],
    ['_socket(tree, "Hole Tolerant", "INPUT", "NodeSocketBool", "Tolerate meshes that are not closed, more slowly.", False)',
      '_socket(tree, "Hole Tolerant", "INPUT", "NodeSocketInt", "Tolerate meshes that are not closed, more slowly.", 0, 0, 1)'],
    ['_socket(tree, "Density"', '_socket(tree, "Point Density"'], ['group_in.outputs["Density"]', 'group_in.outputs["Point Density"]'],
    ['GROUPS = (SCATTER_ON_SURFACE, CURVE_TO_MESH, BOOLEAN_CUT)', 'GROUPS = (SCATTER_ON_SURFACE, CURVE_TO_MESH, BOOLEAN_CUT, "Paint")'],
    ['def build_library():', 'def build_paint():\n    tree = _tree("Paint", "Assign a material to geometry.")\n' +
      '    _socket(tree, "Geometry", "INPUT", "NodeSocketGeometry", "The geometry to paint.")\n' +
      '    _socket(tree, "Finish", "INPUT", "NodeSocketMaterial", "The material to assign.")\n' +
      '    _socket(tree, "Geometry", "OUTPUT", "NodeSocketGeometry", "The painted geometry.")\n' +
      '    group_in = _node(tree, "NodeGroupInput", (-300, 0))\n    group_out = _node(tree, "NodeGroupOutput", (300, 0))\n' +
      '    _link(tree, group_in.outputs["Geometry"], group_out.inputs["Geometry"])\n    return tree\n\n\ndef build_library():'],
    ['(build_scatter_on_surface(), build_curve_to_mesh(), build_boolean_cut())', '(build_scatter_on_surface(), build_curve_to_mesh(), build_boolean_cut(), build_paint())'],
  ]);
  const into = join(root, 'drifted-out');
  const result = await bake(saved, { into, assetTooling: drifted });
  expect(result.code).not.toBe(0);
  expect(result.stdout).toBe('');
  expect(result.stderr).toContain("Curve to Mesh (tube): the library group's interface changed since this graph was saved: input 'Twist' (float, default 0) was added.");
  expect(result.stderr).toContain("Boolean Cut (cut): the library group's interface changed since this graph was saved: input 'Hole Tolerant' changed from boolean to integer (saved value false kept in the file).");
  expect(result.stderr).toContain("Scatter on Surface (scatter): the library group's interface changed since this graph was saved: input 'Density' (float) was removed (saved value 40 kept in the file); input 'Point Density' (float, default 10) was added.");
  expect(await runs(into)).toEqual([]);

  const { openProject } = await import('../projects/geometry/project.mjs');
  const project = await openProject({ out: into, 'asset-tooling': drifted, 'workflow-editor': editor, 'workflow-runner': runner }, studio);
  // The real listing marks Paint unsupported (its MATERIAL socket); Studio leaves it out of the palette and says why.
  expect(project.catalog.templates.map(item => item.label)).not.toContain('Paint');
  expect(project.catalog.unsupported.map(item => item.name)).toEqual(['Paint']);
  expect(project.notices).toEqual([expect.stringContaining("Paint: input socket 'Finish' has unsupported type MATERIAL")]);
  const paint = structuredClone(saved);
  paint.document.nodes.push({ id: 'paint', kind: 'geometry-nodes.group.paint', label: 'Paint', x: 0, y: 0, inputs: [], outputs: [], data: { finish: 'stone' } });
  expect(() => project.compile(JSON.stringify(paint))).toThrow("Paint (paint): the library group can no longer run in Studio: Paint: input socket 'Finish' has unsupported type MATERIAL");
  expect(() => project.compile(JSON.stringify(paint))).toThrow('Its saved settings are kept in the file: finish = "stone".');
  // The producer refuses to run it too.
  const { runGeometryNodeGroup } = await import(join(drifted, 'src/geometry-nodes.ts'));
  await expect(runGeometryNodeGroup({ schemaVersion: 1, group: 'Paint', values: {}, geometry: {} }, { outputDirectory: join(root, 'paint'), cacheDirectory: join(into, '.geometry-cache') }))
    .rejects.toThrow(/unsupported type MATERIAL/);
}, 300_000);

test('a library edit that keeps every interface runs, reports the digest change per node and reproduces the geometry', async () => {
  const edited = await libraryCopy('edited', [['LIBRARY_VERSION = 1\n', 'LIBRARY_VERSION = 1\n# An edit that changes no interface (procgen-studio#7 integration test).\n']]);
  const into = join(root, 'edited-out');
  const result = await bake(saved, { into, assetTooling: edited });
  expect(result.code, result.stderr).toBe(0);
  const notices = result.events.filter(event => event.startsWith('Library: '));
  expect(notices).toHaveLength(3);
  for (const notice of notices) expect(notice).toMatch(/saved against asset-tooling\.geometry-nodes v1 \([0-9a-f]{12}\); the library is now asset-tooling\.geometry-nodes v1 \([0-9a-f]{12}\)\. The group's interface is unchanged, but its geometry may differ\.$/);
  const run = await readRun(result.stdout);
  expect(run.manifest.notices).toEqual(notices.map(notice => notice.slice('Library: '.length)));
  expect(run.manifest.library.sha256).not.toBe(first.manifest.library.sha256);
  // Another library digest is another cache key, so Blender reran; the geometry is the same bytes.
  for (const label of ['Curve to Mesh (tube)', 'Boolean Cut (cut)', 'Scatter on Surface (scatter)']) expect(cacheOf(result, label)).toBe('miss');
  expect(run.digests).toEqual(first.digests);
}, 300_000);
