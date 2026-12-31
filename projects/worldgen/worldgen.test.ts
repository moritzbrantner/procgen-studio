// The settings, the checks on what Worldgen returned and the run's page, without a producer. The files here are made up;
// test/worldgen.integration.ts checks real ones.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { plan, sources, type Entry } from './catalog.ts';
import { readPlan } from './producer.ts';
import { countPosesOnMap, digest, type Grid, type Manifest, type Routes, type WorldRequest } from './world.ts';
import type { RunFile } from '../../src/project.ts';
import { buildPlanViewer } from './viewer.ts';

const [seed, biomes, settlements] = sources as unknown as [Entry, Entry, Entry];
const thresholds = { ...biomes.template.data, tundra: { maxTemperature: -0.05 } };
const request = { version: 1, ...seed.request({ seed: 'a<b' }), ...biomes.request(thresholds), ...settlements.request({ density: 0.5, rules: {} }),
  ...plan.request({ centreX: 0, centreZ: 0, halfExtent: 60, metresPerPixel: 32 }) } as unknown as WorldRequest;
const grid: Grid & { origin: number[] } = { width: 4, height: 4, origin: [-48, -48], spacing: 32, bounds: { min: [-64, -64], max: [64, 64] } };

/** Only a PNG's header: its size, bit depth and colour type. */
function png(width: number, height: number, depth: number, colour: number) {
  const bytes = Buffer.alloc(33);
  bytes.write('\x89PNG\r\n\x1a\n', 0, 'latin1');
  bytes.write('IHDR', 12, 'latin1');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  bytes[24] = depth;
  bytes[25] = colour;
  return bytes;
}
const street: Routes['ways'][number] = { kind: 'street', width: 3, points: [[90, 0], [95, 10]] };
const routes: Routes = {
  version: 1,
  settlements: [{ kind: 'village', centre: [60, 0], radius: 40 }],
  ways: [{ kind: 'road', width: 4, points: [[-500, 0], [500, 0]] }, street],
  riverRoute: { seconds: 1, stills: [{ name: 'low', frame: 1 }], poses: [{ position: [0, 5, -60] }, { position: [0, 5, 60] }] },
};
let directory: string;
beforeAll(async () => { directory = await mkdtemp(join(tmpdir(), 'procgen-worldgen-')); });
afterAll(() => rm(directory, { recursive: true, force: true }));

async function read(changed = {}, manifestChanges = {}) {
  const contents = { minimap: png(4, 4, 8, 2), heightfield: png(4, 4, 16, 0), routes: Buffer.from(JSON.stringify(routes)), ...changed };
  const files = {} as Manifest['files'] & Record<string, RunFile>;
  for (const [key, bytes] of Object.entries(contents)) {
    const path = key + (key === 'routes' ? '.json' : '.png');
    await writeFile(join(directory, path), bytes);
    files[key] = { path, sha256: await digest(bytes), byteLength: bytes.length };
  }
  Object.assign(files.heightfield, { minMetres: -1.25, maxMetres: 30 });
  return readPlan(directory, request, { version: 1, request, grid, worldgen: { commit: 'c'.repeat(40) }, files, ...manifestChanges });
}
const withRoutes = (change: (copy: Routes) => void) => {
  const copy = structuredClone(routes);
  change(copy);
  return { routes: Buffer.from(JSON.stringify(copy)) };
};

test('the settings become the request, and broken ones are refused', () => {
  expect(request).toEqual({ version: 1, seed: 'a<b',
    biomes: { tundra: { maxTemperature: -0.05 }, alpine: { minContinentalness: 0.22, minRuggedness: -0.05 }, drylands: { maxMoisture: -0.2 }, forest: { minMoisture: 0.12 } },
    settlements: { density: 0.5, rules: {} }, area: { centre: [0, 0], halfExtent: 60 }, metresPerPixel: 32 });
  expect(() => seed.request({ seed: ' ' })).toThrow('give the world seed');
  expect(() => biomes.request({ ...thresholds, forest: { minMoisture: '0' } })).toThrow('Biome: forest.minMoisture must be a number');
  expect(() => biomes.request({ ...thresholds, tundra: { minTemperature: 0 } })).toThrow('Biome: tundra has no setting called minTemperature');
  expect(() => biomes.request({ tundra: thresholds.tundra })).toThrow('Biome: alpine must be an object');
  expect(() => settlements.request({ density: '1', rules: {} })).toThrow('density must be a number');
  expect(() => settlements.request({ density: 1, rules: [] })).toThrow('must be a JSON object');
  expect(() => plan.request({ ...plan.template.data, zoom: 2 })).toThrow('no setting called zoom');
});

test('files that fit the request are accepted, and a wrong image or manifest is refused', async () => {
  expect((await read()).routes).toEqual(routes);
  await expect(read({ heightfield: png(4, 5, 16, 0) })).rejects.toThrow('The heightfield is 4 × 5 pixels, not the 4 × 4 of its grid');
  await expect(read({ heightfield: png(4, 4, 8, 0) })).rejects.toThrow('not 16-bit greyscale');
  await expect(read({ minimap: Buffer.from('no picture, but long enough to hold a header') })).rejects.toThrow('not a PNG');
  await expect(read({}, { request: { ...request, seed: 'other' } })).rejects.toThrow('another request');
  await expect(read({}, { grid: { ...grid, width: 2, bounds: { min: [-64, -64], max: [0, 64] } } })).rejects.toThrow('does not cover');
  const { manifest } = await read();
  await writeFile(join(directory, 'minimap.png'), png(4, 4, 8, 6));
  await expect(readPlan(directory, request, manifest)).rejects.toThrow('minimap.png differs');
});

test('a road may cross the edge, but a way off the map is refused, and a flight that leaves the map is counted', async () => {
  await expect(read(withRoutes(copy => { copy.ways[0]!.points = [[100, 0], [500, 0]]; }))).rejects.toThrow('Way 0 (road) is off the map');
  await expect(read(withRoutes(copy => { copy.settlements = []; }))).rejects.toThrow('Way 1 (street) is off the map');
  await expect(read(withRoutes(copy => { copy.ways[0]!.points = [[0, 0], [null as unknown as number, 0]]; }))).rejects.toThrow('not a line');
  expect(countPosesOnMap(routes, grid.bounds)).toBe(2);
  const { routes: left } = await read(withRoutes(copy => { copy.riverRoute.poses[1]!.position = [0, 5, 70]; }));
  expect(countPosesOnMap(left, grid.bounds)).toBe(1);
});

test('the page shows the three outputs and escapes the seed', async () => {
  const html = buildPlanViewer(await read());
  for (const part of ['src="minimap.png" width="4" height="4"', 'src="heightfield.png"', 'viewBox="-64 -64 128 128"', 'class="way road"',
    '<span>-1.3 m</span>', '<dt>Biomes</dt><dd>tundra.maxTemperature -0.05, alpine.minContinentalness 0.22,', '1 village', '1 road, 1 street', 'all of it on the map', '<h1>a&lt;b</h1>']) expect(html).toContain(part);
  expect(html).not.toContain('a<b');
});
