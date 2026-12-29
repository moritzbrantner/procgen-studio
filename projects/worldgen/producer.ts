// Runs Worldgen's worldgen-studio command from its checkout and checks what it returned against the request and against
// its own manifest. Generation is Worldgen's: this module reads its files and makes none of their content.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { RunFile } from '../../src/project.ts';
import { outputs, type OutputKey } from './catalog.ts';

type Pair = [x: number, z: number];
type Bounds = { min: Pair; max: Pair };
/** The request `worldgen-studio` reads. `rules` and `biomes` are Worldgen's own to check. */
export type WorldRequest = {
  version: number; seed: string; biomes: Record<string, Record<string, number>>; settlements: { density: number; rules: Record<string, unknown> };
  area: { centre: Pair; halfExtent: number }; metresPerPixel: number;
};
export type Grid = { width: number; height: number; spacing: number; bounds: Bounds };
export type Manifest = {
  version: number; request: WorldRequest; worldgen: { commit?: string | null }; grid: Grid;
  files: { minimap: RunFile; heightfield: RunFile & { minMetres: number; maxMetres: number }; routes: RunFile };
};
export type Routes = {
  version: number;
  settlements: { kind: string; centre: Pair; radius: number }[];
  ways: { kind: string; width: number; points: Pair[] }[];
  riverRoute: { seconds: number; poses: { position: [x: number, y: number, z: number] }[]; stills: { name: string; frame: number }[] };
};
export type World = { manifest: Manifest; routes: Routes };

const crate = 'worldgen-studio';
export const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** Run the command for the request at `requestPath` into `directory` and return its manifest. */
export async function runWorldgen(checkout: string, requestPath: string, directory: string, signal?: AbortSignal): Promise<Manifest> {
  if (!existsSync(join(checkout, 'apps', crate, 'Cargo.toml'))) {
    throw new Error(`Worldgen at ${checkout} has no ${crate} command. Pass --worldgen with a checkout of its main branch.`);
  }
  // cargo run rebuilds only after an edit, so a checkout passed with --worldgen never runs a stale binary.
  const child = Bun.spawn(['cargo', 'run', '--release', '--quiet', '-p', crate, '--', requestPath, directory],
    { cwd: checkout, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', ...(signal ? { signal } : {}) });
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  signal?.throwIfAborted();
  if (code !== 0) throw new Error(stderr.trim().replaceAll(requestPath + ': ', '') || `${crate} exited with code ${code}`);
  return JSON.parse(stdout);
}

function checkImage(key: OutputKey, bytes: Buffer, grid: Grid, format: { depth: number; colour: number; name: string }) {
  if (bytes.toString('latin1', 1, 4) !== 'PNG' || bytes.toString('latin1', 12, 16) !== 'IHDR') throw new Error(`The ${key} is not a PNG`);
  const [width, height] = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  if (width !== grid.width || height !== grid.height) {
    throw new Error(`The ${key} is ${width} × ${height} pixels, not the ${grid.width} × ${grid.height} of its grid`);
  }
  if (bytes[24] !== format.depth || bytes[25] !== format.colour) throw new Error(`The ${key} is not ${format.name}`);
}

const isPoint = (value: unknown, length: number) => Array.isArray(value) && value.length === length && value.every(Number.isFinite);
const both = [0, 1] as const;
const overlaps = (a: Bounds, b: Bounds) => both.every(axis => a.min[axis] <= b.max[axis] && b.min[axis] <= a.max[axis]);
function boundsAround(points: Pair[], margin: number): Bounds {
  const edge = (pick: (a: number, b: number) => number, axis: 0 | 1, from: number) => points.reduce((most, point) => pick(most, point[axis]), from);
  return { min: [edge(Math.min, 0, Infinity) - margin, edge(Math.min, 1, Infinity) - margin],
    max: [edge(Math.max, 0, -Infinity) + margin, edge(Math.max, 1, -Infinity) + margin] };
}
/** Worldgen counts a way's shoulders, less than this many metres, as part of it. */
const shoulder = 2;

/**
 * Refuse routes that do not belong to the map. Worldgen returns each way whole, so a road may run on past the edge. It
 * still has to reach the map, and a street has to reach it or belong to a settlement in the list.
 */
export function checkRoutes(routes: Routes, bounds: Bounds) {
  const { version, settlements, ways, riverRoute } = routes;
  if (version !== 1 || !Array.isArray(settlements) || !Array.isArray(ways) || !Array.isArray(riverRoute?.poses)) throw new Error('Unknown routes format');
  for (const [index, { kind, width, points }] of ways.entries()) {
    if (!Array.isArray(points) || points.length < 2 || !points.every(point => isPoint(point, 2))) throw new Error(`Way ${index} (${kind}) is not a line`);
    const extent = boundsAround(points, width / 2 + shoulder);
    const places = kind === 'road' ? [] : settlements.map(({ centre, radius }) => boundsAround([centre], radius));
    if (![bounds, ...places].some(place => overlaps(extent, place))) throw new Error(`Way ${index} (${kind}) is off the map`);
  }
  if (!riverRoute.poses.length || !riverRoute.poses.every(pose => isPoint(pose.position, 3))) throw new Error('The river flight has no usable camera positions');
}

/** How many camera positions of the river flight are over the map. The flight is fixed by the world, so a small or distant area cuts it. */
export function countPosesOnMap({ riverRoute }: Pick<Routes, 'riverRoute'>, { min, max }: Bounds): number {
  return riverRoute.poses.filter(({ position: [x, , z] }) => x >= min[0] && x <= max[0] && z >= min[1] && z <= max[1]).length;
}

/** Read the files that a manifest names, refuse what does not fit the request, and return what the viewer and metrics show. */
export async function readPlan(directory: string, request: WorldRequest, manifest: Manifest): Promise<World> {
  if (manifest.version !== 1 || !isDeepStrictEqual(manifest.request, request)) throw new Error('Worldgen answered another request');
  const { width, height, spacing, bounds } = manifest.grid;
  const { centre, halfExtent } = request.area;
  for (const [axis, pixels] of [[0, width], [1, height]] as const) {
    if (bounds.max[axis] - bounds.min[axis] !== pixels * spacing) throw new Error('The grid does not fill its bounds');
    // Worldgen reads the area in 32-bit floats, a centimetre apart at its furthest centre.
    const least = halfExtent - 0.01;
    if (bounds.min[axis] > centre[axis] - least || bounds.max[axis] < centre[axis] + least) throw new Error('The map does not cover the requested area');
  }
  const read = async (key: OutputKey) => {
    const path = outputs.find(output => output.key === key)?.path;
    const entry = manifest.files[key];
    if (!path || entry?.path !== path) throw new Error(`Worldgen wrote no ${path}`);
    const bytes = await readFile(join(directory, path));
    if (bytes.length !== entry.byteLength || digest(bytes) !== entry.sha256) throw new Error(`${path} differs from its manifest entry`);
    return bytes;
  };
  const files = { minimap: await read('minimap'), heightfield: await read('heightfield'), routes: await read('routes') };
  checkImage('minimap', files.minimap, manifest.grid, { depth: 8, colour: 2, name: '8-bit RGB' });
  checkImage('heightfield', files.heightfield, manifest.grid, { depth: 16, colour: 0, name: '16-bit greyscale' });
  const { minMetres, maxMetres } = manifest.files.heightfield;
  if (!Number.isFinite(minMetres) || !(maxMetres >= minMetres)) throw new Error('The heightfield has no height range');
  const routes: Routes = JSON.parse(files.routes.toString('utf8'));
  checkRoutes(routes, bounds);
  return { manifest, routes };
}
