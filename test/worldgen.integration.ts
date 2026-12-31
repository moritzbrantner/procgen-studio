// Real integration: the saved Worldgen graph through `bun src/cli.ts bake`, the project adapter and Worldgen's
// worldgen-studio command. Run it explicitly; it is not part of `bun test ./test`:
//
//   bun run producers && bun test ./test/worldgen.integration.ts
//
// WORLDGEN_TEST_DIR names another Worldgen checkout than the pinned one. Missing prerequisites fail; nothing is skipped.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { PNG } from 'pngjs';
import { openProject } from '../projects/worldgen/project.ts';
import { readPlan } from '../projects/worldgen/producer.ts';
import { countPosesOnMap, digest, type Grid, type Manifest, type Routes, type WorldRequest } from '../projects/worldgen/world.ts';
import { pinnedCheckout } from '../src/producers.ts';
import type { SavedFile } from './graph.ts';

const studio = resolve(import.meta.dir, '..');
const checkouts = Object.fromEntries(([['workflow-editor', 'WORKFLOW_EDITOR_TEST_DIR'], ['workflow-runner', 'WORKFLOW_RUNNER_TEST_DIR'],
  ['worldgen', 'WORLDGEN_TEST_DIR']] as const).map(([name, variable]) => [name, resolve(process.env[variable] ?? pinnedCheckout(name))]));
const saved: SavedFile = JSON.parse(await readFile(join(studio, 'projects/worldgen/worldgen.workflow.json'), 'utf8'));
const minutes = 60_000;
type Run = Awaited<ReturnType<typeof run>>;
/** Changes the settings of the saved graph's nodes, by node ID. */
type Change = (data: Record<string, any>) => unknown;
type Pair = [x: number, z: number];
type Colour = [red: number, green: number, blue: number];
let out: string, first: Run, small: Run;

async function bake(change: Change = () => {}) {
  const file = structuredClone(saved);
  change(Object.fromEntries(file.document.nodes.map(node => [node.id, node.data])));
  const path = join(out, `workflow-${crypto.randomUUID()}.json`);
  await writeFile(path, JSON.stringify(file));
  const child = Bun.spawn([process.execPath, 'src/cli.ts', 'bake', '--project', 'projects/worldgen/project.ts', '--workflow', path, '--out', out,
    ...Object.entries(checkouts).flatMap(([name, checkout]) => ['--' + name, checkout])], { cwd: studio, stdout: 'pipe', stderr: 'pipe' });
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  return { code, dir: stdout.trim(), stderr: stderr.trim() };
}

/** A run's files, with the images decoded here and not by the adapter. */
async function run(change?: Change) {
  const { code, dir, stderr } = await bake(change);
  expect(code, stderr).toBe(0);
  const json = async (name: string) => JSON.parse(await readFile(join(dir, name), 'utf8'));
  const [request, manifest, routes, receipt] = await Promise.all(['request.json', 'manifest.json', 'routes.json', 'workflow.receipt.json'].map(json)) as [WorldRequest, Manifest & { grid: Grid & { origin: Pair } }, Routes, any];
  const [minimap, heightfield] = await Promise.all(['minimap.png', 'heightfield.png'].map(name => readFile(join(dir, name)))) as [Buffer<ArrayBuffer>, Buffer<ArrayBuffer>];
  const { grid, files: { heightfield: { minMetres, maxMetres } } } = manifest;
  const picture = PNG.sync.read(minimap), relief = PNG.sync.read(heightfield, { skipRescale: true });
  const pixel = ([x, z]: Pair) => Math.round((z - grid.origin[1]) / grid.spacing) * grid.width + Math.round((x - grid.origin[0]) / grid.spacing);
  return {
    dir, request, manifest, routes, receipt, minimap, heightfield, picture, relief,
    // pngjs gives four channels for a grey image.
    height: (point: Pair) => minMetres + relief.data[pixel(point) * 4]! / 65535 * (maxMetres - minMetres),
    colour: (point: Pair) => [...picture.data.subarray(pixel(point) * 4, pixel(point) * 4 + 3)] as Colour,
  };
}
const inside = ({ min, max }: Grid['bounds']) => ([x, z]: Pair) => x > min[0] && x < max[0] && z > min[1] && z < max[1];

beforeAll(async () => {
  out = await mkdtemp(join(tmpdir(), 'procgen-worldgen-'));
  first = await run();
}, 5 * minutes);
afterAll(async () => { if (out) await rm(out, { recursive: true, force: true }); });

test('the saved graph gives a map, a heightfield and routes of the same ground', async () => {
  const { manifest: { grid, worldgen }, picture, relief, routes, receipt } = first;
  // 1600 m asked for, in whole 64 m chunks: from -800 to 864.
  expect(grid.bounds).toEqual({ min: [-800, -800], max: [864, 864] });
  expect([picture.width, picture.height, relief.width, relief.height]).toEqual([832, 832, 832, 832]);
  expect(relief.depth).toBe(16);
  expect(new Set(relief.data.filter((_, index) => index % 4 === 0)).size).toBeGreaterThan(1000);
  // The camera flies over the river without leaving the map or going underground, by the decoded heights.
  expect(countPosesOnMap(routes, grid.bounds)).toBe(1800);
  const clearances = routes.riverRoute.poses.map(({ position: [x, y, z] }) => y - first.height([x, z]));
  expect(Math.min(...clearances)).toBeGreaterThan(0);

  const git = Bun.spawnSync(['git', 'rev-parse', 'HEAD'], { cwd: checkouts.worldgen! }).stdout.toString().trim();
  expect(worldgen.commit).toStartWith(git);
  expect(receipt.producers.worldgen).toMatchObject({ revision: git, used: true, override: checkouts.worldgen !== pinnedCheckout('worldgen') });
  expect(receipt.producers['asset-tooling'].used).toBe(false);
  for (const file of receipt.files) expect(await digest(await readFile(join(first.dir, file.path)))).toBe(file.sha256);
  const project = await openProject({ out, ...checkouts }, studio);
  expect(await project.completed(basename(first.dir))).toMatchObject({ status: 'succeeded', assetOutputs: [{ key: 'minimap' }, { key: 'heightfield' }, { key: 'routes' }, {}] });
  expect(await project.metrics!(basename(first.dir))).toMatchObject({ Villages: 4, 'River flight on the map': '1800 of 1800 frames' });
}, minutes);

test('the same graph gives the same bytes again', async () => {
  const again = await run();
  expect(again.dir).not.toBe(first.dir);
  for (const key of ['minimap', 'heightfield', 'routes'] as const) expect(again.manifest.files[key].sha256).toBe(first.manifest.files[key].sha256);
  expect([again.minimap.equals(first.minimap), again.heightfield.equals(first.heightfield)]).toEqual([true, true]);
}, 2 * minutes);

test('another seed moves the ground and keeps the grid', async () => {
  const other = await run(({ seed }) => { seed.seed = 'blue lake'; });
  expect(other.manifest.grid).toEqual(first.manifest.grid);
  let moved = 0;
  for (let index = 0; index < 200; index++) {
    const point: Pair = [-700 + (index % 20) * 75, -700 + Math.floor(index / 20) * 150];
    if (Math.abs(other.height(point) - first.height(point)) > 0.5) moved++;
  }
  expect(moved).toBeGreaterThan(100);
}, 2 * minutes);

test('the Biome node starts from the producer\'s defaults', async () => {
  const child = Bun.spawnSync(['cargo', 'run', '--release', '--quiet', '-p', 'worldgen-studio', '--', '--print-default-biomes'], { cwd: checkouts.worldgen! });
  expect(first.request.biomes).toEqual(JSON.parse(child.stdout.toString()));
}, minutes);

test('more tundra greys the minimap where it grows, and the seed, the grid, the river\'s course and the other settings stay', async () => {
  const cold = await run(({ biomes }) => { biomes.tundra.maxTemperature = -0.05; });
  expect(cold.minimap.equals(first.minimap)).toBe(false);
  expect(cold.request).toEqual({ ...first.request, biomes: { ...first.request.biomes, tundra: { maxTemperature: -0.05 } } });
  expect(cold.manifest.grid).toEqual(first.manifest.grid);
  const course = ({ routes }: Run) => routes.riverRoute.poses.map(({ position: [x, , z] }) => [x, z]);
  expect(course(cold)).toEqual(course(first));

  // Of the minimap's ground colours only tundra is a grey with a little green. Shading keeps the proportions.
  const isTundra = ([red, green, blue]: Colour) => Math.abs(blue / red - 1) < 0.08 && green / red > 1.06 && green / red < 1.22;
  const points = Array.from({ length: 6400 }, (_, index): Pair => [-790 + (index % 80) * 20.5, -790 + Math.floor(index / 80) * 20.5]);
  const before = points.filter(point => isTundra(first.colour(point))), after = points.filter(point => isTundra(cold.colour(point)));
  expect(before.length).toBeGreaterThan(500);
  expect(after.length).toBeGreaterThan(before.length * 1.5);
  // The threshold only adds tundra: what was tundra stays, but for a few points under a moved way.
  expect(before.filter(point => isTundra(cold.colour(point))).length / before.length).toBeGreaterThan(0.95);
}, 2 * minutes);

test('without settlements the ways leave the minimap, and the ground, the grid and the river flight stay', async () => {
  const empty = await run(({ settlements }) => { settlements.density = 0; });
  expect(empty.routes.settlements).toEqual([]);
  expect(empty.routes.ways).toEqual([]);
  expect(empty.heightfield.equals(first.heightfield)).toBe(true);
  expect(empty.manifest.grid).toEqual(first.manifest.grid);
  expect(empty.routes.riverRoute).toEqual(first.routes.riverRoute);
  // The routes lie where the minimap draws them: along the roads the two pictures differ, across the map they mostly agree.
  const differs = (point: Pair) => first.colour(point).some((value, channel) => Math.abs(value - empty.colour(point)[channel]!) > 8);
  const share = (points: readonly Pair[]) => points.filter(differs).length / points.length;
  const roads = first.routes.ways.filter(way => way.kind === 'road').flatMap(way => way.points).filter(inside(first.manifest.grid.bounds));
  const everywhere = Array.from({ length: 1600 }, (_, index): Pair => [-790 + (index % 40) * 41, -790 + Math.floor(index / 40) * 41]);
  expect(roads.length).toBeGreaterThan(200);
  expect(share(roads)).toBeGreaterThan(0.9);
  expect(share(everywhere)).toBeLessThan(0.2);
}, 2 * minutes);

test('a changed rule moves the ways, and a refused one names its field and leaves no run', async () => {
  const area: Change = ({ world }) => Object.assign(world, { centreX: 289, centreZ: -464, halfExtent: 100 });
  const gentle = await run(data => { area(data); data.settlements.rules = { roads: { path: { maxGrade: 0.05 } } }; });
  small = await run(area);
  expect(gentle.routes.ways).not.toEqual(small.routes.ways);
  expect(gentle.minimap.equals(small.minimap)).toBe(false);
  expect(gentle.heightfield.equals(small.heightfield)).toBe(true);
  // A small area does not hold the whole river flight. That is reported and no error.
  expect(countPosesOnMap(small.routes, small.manifest.grid.bounds)).toBeLessThan(1800);

  const before = await readdir(join(out, 'runs'));
  for (const [field, change] of [
    ['settlements.rules.region.cell', ({ settlements }) => { settlements.rules = { region: { cell: 1 } }; }],
    ['biomes.forest.minMoisture', ({ biomes }) => { biomes.forest.minMoisture = -0.5; }],
  ] as [field: string, change: Change][]) {
    const refused = await bake(change);
    expect(refused.code).not.toBe(0);
    expect(refused.stderr).toContain(field);
  }
  expect(await readdir(join(out, 'runs'))).toEqual(before);
  expect((await readdir(out)).filter(name => name.startsWith('.building-'))).toEqual([]);
}, 3 * minutes);

test('negative control: a heightfield of the wrong size and routes that leave the map are caught', async () => {
  // Real files put in the wrong place, each with a manifest that vouches for it.
  const copy = join(out, 'tampered');
  await cp(first.dir, copy, { recursive: true });
  const tampered = async (key: keyof Manifest['files'], bytes: Uint8Array<ArrayBuffer>) => {
    const manifest = structuredClone(first.manifest);
    await writeFile(join(copy, manifest.files[key].path), bytes);
    Object.assign(manifest.files[key], { sha256: await digest(bytes), byteLength: bytes.length });
    return readPlan(copy, first.request, manifest);
  };
  expect(await readPlan(copy, first.request, first.manifest)).toBeDefined();
  await expect(tampered('heightfield', small.heightfield)).rejects.toThrow(/The heightfield is \d+ × \d+ pixels, not the 832 × 832 of its grid/);
  await tampered('heightfield', first.heightfield);
  // A road moved 3 km east is off the map. A flight moved there leaves it.
  const moved = structuredClone(first.routes);
  const road = moved.ways.findIndex(way => way.kind === 'road');
  moved.ways[road]!.points = moved.ways[road]!.points.map(([x, z]) => [x + 3000, z]);
  await expect(tampered('routes', Buffer.from(JSON.stringify(moved)))).rejects.toThrow(`Way ${road} (road) is off the map`);
  const flown = structuredClone(first.routes);
  flown.riverRoute.poses[900]!.position[0] += 3000;
  expect(countPosesOnMap(flown, first.manifest.grid.bounds)).toBe(1799);
}, minutes);
