// Real integration: the saved field-path workflow through `bun src/cli.ts bake`, the project adapter, Asset Tooling's
// field-path family and the rust-kernels WFC binary. Run it explicitly; it is not part of `bun test ./test`:
//
//   FIELD_PATH_WFC_KERNEL=/abs/rust-kernels/target/release/wfc-simple-tiled \
//     bun test ./test/field-path.integration.ts
//
// FIELD_PATH_ASSET_TOOLING names another Asset Tooling checkout than the pinned one. Missing prerequisites fail the file; nothing here is skipped.
import { beforeAll, afterAll, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { accessSync, constants, existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { pinnedCheckout } from '../src/producers.ts';
import type { SavedFile } from './graph.ts';
import type { Layout } from '../projects/field-path/viewer.ts';
import type { KernelRequest } from '../projects/field-path/wfc.ts';

const studio = resolve(import.meta.dir, '..');
const workspace = resolve(studio, '..');
const assets = resolve(process.env.FIELD_PATH_ASSET_TOOLING ?? pinnedCheckout('asset-tooling'));
const kernel = resolve(process.env.FIELD_PATH_WFC_KERNEL ?? join(workspace, 'rust-kernels/target/release/wfc-simple-tiled'));
const editor = resolve(process.env.WORKFLOW_EDITOR_TEST_DIR ?? pinnedCheckout('workflow-editor'));
const runner = resolve(process.env.WORKFLOW_RUNNER_TEST_DIR ?? pinnedCheckout('workflow-runner'));

const missing = [
  [join(assets, 'src/field-path-tiles.ts'), 'Asset Tooling with the field-path family (FIELD_PATH_ASSET_TOOLING)'],
  [join(editor, 'dist/persistence.js'), 'a built Workflow Editor (WORKFLOW_EDITOR_TEST_DIR)'],
  [join(runner, 'dist/index.js'), 'a built Workflow Runner (WORKFLOW_RUNNER_TEST_DIR)'],
].filter(([path]) => !existsSync(path!)).map(([path, what]) => `${what}: ${path} is missing`);
try { accessSync(kernel, constants.X_OK); } catch {
  missing.push(`the wfc-simple-tiled binary (FIELD_PATH_WFC_KERNEL): ${kernel} is not executable; run cargo build --release -p rust-kernels-wfc-json in rust-kernels`);
}
if (missing.length) throw new Error('Field-path integration prerequisites are missing:\n- ' + missing.join('\n- '));

// The producer's own reference evaluator, renderer and decoder: independent of the adapter and of the kernel.
const tiles = await import(join(assets, 'src/field-path-tiles.ts'));
const { decodePng } = await import(join(assets, 'src/lod-bake.ts'));

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const git = (cwd: string, ...args: string[]) => Bun.spawnSync(['git', ...args], { cwd }).stdout.toString().trim();
const saved: SavedFile = JSON.parse(await readFile(join(studio, 'projects/field-path/workflow.json'), 'utf8'));
const layoutNode = (file: SavedFile) => file.document.nodes.find(node => node.kind === 'field-path.wfc')!;
const codes = (grid: readonly string[][]) => grid.map(row => row.map(id => {
  expect(id).toMatch(/^path\.[01]{4}$/);
  return id.slice('path.'.length);
}));
let out: string;

async function bake(file: SavedFile, ...extra: string[]) {
  const path = join(out, `workflow-${crypto.randomUUID()}.json`);
  await writeFile(path, JSON.stringify(file, null, 2));
  const child = Bun.spawn([process.execPath, 'src/cli.ts', 'bake', '--project', 'projects/field-path/project.ts', '--workflow', path,
    '--asset-tooling', assets, '--wfc-kernel', kernel, '--workflow-editor', editor, '--workflow-runner', runner, '--out', out, ...extra],
  { cwd: studio, stdout: 'pipe', stderr: 'pipe' });
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  return { code, stdout: stdout.trim(), stderr: stderr.trim() };
}

async function readRun(dir: string) {
  const layout: Layout = JSON.parse(await readFile(join(dir, 'layout.json'), 'utf8'));
  return { dir, layout, png: await readFile(join(dir, 'layout.png')), request: JSON.parse(await readFile(join(dir, 'kernel-request.json'), 'utf8')),
    receipt: JSON.parse(await readFile(join(dir, 'workflow.receipt.json'), 'utf8')) };
}

const runs = async () => existsSync(join(out, 'runs')) ? (await readdir(join(out, 'runs'))).sort() : [];
let first: Awaited<ReturnType<typeof readRun>>;

beforeAll(async () => {
  out = await mkdtemp(join(tmpdir(), 'procgen-field-path-'));
});
afterAll(async () => { if (out && !process.env.FIELD_PATH_KEEP_OUTPUT) await rm(out, { recursive: true, force: true }); });

test('the saved fixture is a 6×5 closed-boundary layout with one pinned interior path tile', () => {
  const data = layoutNode(saved).data;
  expect([data.width, data.height]).toEqual([6, 5]);
  expect(data.pins).toHaveLength(1);
  const [pin] = data.pins;
  expect(pin.x > 0 && pin.x < 5 && pin.y > 0 && pin.y < 4).toBe(true);
  expect(pin.tile).not.toBe('path.0000');
});

test('bakes the saved workflow with the real producer and kernel; the independent evaluator accepts the exact grid', async () => {
  const result = await bake(saved);
  expect(result.code, result.stderr).toBe(0);
  first = await readRun(result.stdout);
  const { layout, png, request, receipt } = first;
  const data = layoutNode(saved).data;
  expect(layout.grid).toHaveLength(5);
  expect(layout.grid.every(row => row.length === 6)).toBe(true);
  const [pin] = data.pins;
  expect(layout.grid[pin.y]![pin.x]).toBe(pin.tile);
  const rows = codes(layout.grid);
  const report = tiles.evaluateFieldPathLayout(rows);
  expect(report.mismatches).toEqual([]);
  expect(report.openEdges).toEqual([]);
  expect(report.connections).toBeGreaterThan(0);
  for (const id of layout.grid.flat()) expect(data.weights[id]).toBeGreaterThan(0);

  // The composed image is the producer's composition of exactly this grid: compare it with the producer's
  // independent world-space renderer of the same rows (its own tests hold the two within one 8-bit level).
  const manifest = await tiles.readFieldPathManifest(assets);
  const resolved = tiles.resolveFieldPath(manifest, { variant: layout.variant });
  const size = resolved.params.size;
  const image = decodePng(png);
  expect([image.width, image.height]).toEqual([6 * size, 5 * size]);
  const world = tiles.renderFieldPathLayout(tiles.fieldPathAppearance(resolved), rows, { turn: resolved.params['end.turn'] });
  const maxDifference = (a: Uint8Array, b: Uint8Array) => a.reduce((max, value, i) => Math.max(max, Math.abs(value - b[i]!)), 0);
  expect(maxDifference(image.pixels, world.pixels)).toBeLessThanOrEqual(1);
  // A different grid renders differently, so the comparison can fail.
  const other = rows.map(row => [...row]);
  other[pin.y]![pin.x] = '0000';
  expect(maxDifference(image.pixels, tiles.renderFieldPathLayout(tiles.fieldPathAppearance(resolved), other, { turn: resolved.params['end.turn'] }).pixels)).toBeGreaterThan(16);

  // Replay inputs: the seed and pins the solver received, the kernel binary and both revisions, the solver stats.
  expect(request.seed).toBe(String(data.seed));
  expect(request.width).toBe(6);
  expect(request.height).toBe(5);
  expect(request.fixed).toContainEqual({ x: pin.x, y: pin.y, tiles: [Number.parseInt(pin.tile.slice(5), 2)] });
  expect(layout.seed).toBe(String(data.seed));
  expect(layout.pins).toEqual(data.pins);
  expect(layout.kernel.sha256).toBe(sha256(await readFile(kernel)));
  expect(layout.kernel.revision).toBe(git(dirname(kernel), 'rev-parse', 'HEAD'));
  expect(layout.producer.revision).toBe(git(assets, 'rev-parse', 'HEAD'));
  for (const [name, path] of Object.entries({ 'workflow-editor': editor, 'workflow-runner': runner, 'asset-tooling': assets })) {
    expect(receipt.producers[name]).toMatchObject({ revision: git(path, 'rev-parse', 'HEAD'), override: path !== pinnedCheckout(name) });
  }
  expect(layout.stats.attempts).toBeGreaterThan(0);
  expect(layout.stats.propagationSteps).toBeGreaterThan(0);
  expect(layout.evaluation).toEqual(report);
  expect(receipt.files.map((file: { path: string }) => file.path)).toContain('layout.png');
  for (const file of receipt.files) expect(sha256(await readFile(join(first.dir, file.path)))).toBe(file.sha256);
  const viewer = await readFile(join(first.dir, 'explore.html'), 'utf8');
  expect(viewer).toContain('data:image/png;base64,' + png.toString('base64'));

  const { openProject } = await import('../projects/field-path/project.ts');
  const project = await openProject({ out, 'asset-tooling': assets, 'wfc-kernel': kernel, 'workflow-editor': editor, 'workflow-runner': runner }, studio);
  const completed = await project.completed(basename(first.dir));
  expect(completed!.status).toBe('succeeded');
  expect(completed!.viewer).toEndWith('/explore.html');
}, 120_000);

test('the same saved workflow bakes the same semantic grid and image again', async () => {
  const result = await bake(saved);
  expect(result.code, result.stderr).toBe(0);
  const again = await readRun(result.stdout);
  expect(again.dir).not.toBe(first.dir);
  expect(again.layout.grid).toEqual(first.layout.grid);
  expect(again.layout.stats).toEqual(first.layout.stats);
  expect(sha256(again.png)).toBe(sha256(first.png));
}, 120_000);

test('a seed sweep over the saved graph gives several valid, distinct layouts', async () => {
  const seeds = [1, 2, 3, 4, 5, 6];
  const result = await bake(saved, '--vary', `layout.seed=${seeds.join(',')}`);
  expect(result.code, result.stderr).toBe(0);
  const lines = result.stdout.split('\n');
  expect(lines).toHaveLength(seeds.length);
  const grids = new Map();
  for (const [index, line] of lines.entries()) {
    const [status, values, dir] = line.split('\t');
    expect(status).toBe('succeeded');
    expect(values).toBe(`layout.seed=${seeds[index]}`);
    const run = await readRun(dir!);
    expect(run.request.seed).toBe(String(seeds[index]));
    const report = tiles.evaluateFieldPathLayout(codes(run.layout.grid));
    expect(report.mismatches).toEqual([]);
    expect(report.openEdges).toEqual([]);
    const pin = layoutNode(saved).data.pins[0];
    expect(run.layout.grid[pin.y]![pin.x]).toBe(pin.tile);
    grids.set(JSON.stringify(run.layout.grid), seeds[index]);
  }
  expect(grids.size).toBeGreaterThanOrEqual(2);
  console.log(`seed sweep ${seeds.join(',')}: ${grids.size} distinct valid layouts`);
}, 300_000);

test('an edited pin in the saved document reaches the solver', async () => {
  const edited = structuredClone(saved);
  layoutNode(edited).data.pins = [{ x: 3, y: 1, tile: 'path.0101' }];
  const result = await bake(edited);
  expect(result.code, result.stderr).toBe(0);
  const run = await readRun(result.stdout);
  expect(run.request.fixed).toContainEqual({ x: 3, y: 1, tiles: [0b0101] });
  expect(run.layout.grid[1]![3]).toBe('path.0101');
  const report = tiles.evaluateFieldPathLayout(codes(run.layout.grid));
  expect(report.mismatches).toEqual([]);
  expect(report.openEdges).toEqual([]);
}, 120_000);

test('negative control: the evaluator rejects a valid grid with one corrupted adjacent pair or an open border', () => {
  const rows = codes(first.layout.grid);
  const pin = layoutNode(saved).data.pins[0];
  const corrupted = rows.map(row => [...row]);
  const code = corrupted[pin.y]![pin.x]!;
  // Flip the east port of the cell east of the pin so it disagrees with the pin's east port.
  const east = corrupted[pin.y]![pin.x + 1]!;
  corrupted[pin.y]![pin.x + 1] = east.slice(0, 3) + (code[1] === '1' ? '0' : '1');
  const report = tiles.evaluateFieldPathLayout(corrupted);
  expect(report.mismatches.length).toBeGreaterThan(0);
  expect(report.mismatches).toContainEqual(expect.objectContaining({ cell: [pin.x, pin.y], edge: 'east' }));
  const open = rows.map(row => [...row]);
  open[0]![0] = '1' + open[0]![0]!.slice(1);
  expect(tiles.evaluateFieldPathLayout(open).openEdges).toContainEqual({ cell: [0, 0], edge: 'north' });
});

test('negative control: two incompatible adjacent pins fail the real workflow with no completed run', async () => {
  const before = await runs();
  const edited = structuredClone(saved);
  layoutNode(edited).data.pins = [{ x: 2, y: 2, tile: 'path.0100' }, { x: 3, y: 2, tile: 'path.0000' }];
  const result = await bake(edited);
  expect(result.code).not.toBe(0);
  expect(result.stdout).toBe('');
  expect(result.stderr).toMatch(/contradiction/i);
  expect(result.stderr).toMatch(/cell \(\d+, \d+\)/);
  expect(await runs()).toEqual(before);
  expect((await readdir(out)).filter(name => name.startsWith('.building-'))).toEqual([]);
}, 120_000);

test('negative control: an exhausted propagation budget is reported as exhausted, not success', async () => {
  const before = await runs();
  const edited = structuredClone(saved);
  layoutNode(edited).data.maxPropagationSteps = 40;
  const result = await bake(edited);
  expect(result.code).not.toBe(0);
  expect(result.stdout).toBe('');
  expect(result.stderr).toMatch(/exhausted/i);
  expect(result.stderr).toMatch(/propagationSteps|propagation step/i);
  expect(result.stderr).not.toMatch(/contradiction/i);
  expect(await runs()).toEqual(before);
}, 120_000);

test('the kernel rejects an invalid request through the adapter binding', async () => {
  const { runKernel, WfcFailure } = await import('../projects/field-path/wfc.ts');
  const request = { schema: 'rust-kernels.wfc.simple-tiled.v1', width: 2, height: 2, seed: '1', limits: { maxAttempts: 4, maxPropagationSteps: 1000 },
    tiles: [{ id: 0, weight: 0 }], adjacency: [] };
  const failure = await runKernel(kernel, request as unknown as KernelRequest).then(() => undefined, error => error) as InstanceType<typeof WfcFailure>;
  expect(failure).toBeInstanceOf(WfcFailure);
  expect(failure.status).toBe('invalid');
  expect(failure.message).toMatch(/zeroWeight/);
});
