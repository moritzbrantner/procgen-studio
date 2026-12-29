// The adapter between the field-path family and rust-kernels' WFC solver. It translates the producer's connection
// metadata into a `rust-kernels.wfc.simple-tiled.v1` request and runs the `wfc-simple-tiled` process binding. It does
// not solve anything itself: observation, propagation and restarts are the kernel's.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { checkoutRevision } from '../../src/producers.ts';
import type { RunOptions } from '../../src/project.ts';
import type { LayoutSettings } from './catalog.ts';

export type Edge = 'north' | 'east' | 'south' | 'west';
type Direction = 'xPos' | 'xNeg' | 'yPos' | 'yNeg';
/** A tile's connection metadata, as Asset Tooling's `readFieldPathConnection` returns it. */
export type Connection = { id: string; code: string; ports: Record<Edge, string> };
export type Piece<Ref> = { id: string; ref: Ref; connection: Connection };
export type KernelRequest = {
  schema: string; width: number; height: number; seed: string; limits: { maxAttempts: number; maxPropagationSteps: number };
  tiles: { id: number; weight: number }[]; adjacency: { from: number; direction: Direction; to: number }[];
  fixed: { x: number; y: number; tiles: number[] }[];
};
export type SolverStats = { attempts: number; failedAttempts: number; observations: number; propagationSteps: number; removals: number };
/** The kernel's answer. `readKernelResponse` checks the fields that its status promises. */
export type KernelResponse = {
  schema: string; status: string; error?: { code?: string; message?: string }; stats?: SolverStats; cell?: { x: number; y: number }; exhaustedBy?: string;
  width?: number; height?: number; tiles?: number[];
};
/** A solved layout: the kernel's answer with its stats, and the grid as rows of piece ids. */
export type Solution = { response: KernelResponse & { stats: SolverStats }; grid: string[][] };

export const kernelSchema = 'rust-kernels.wfc.simple-tiled.v1';
// Image space, as the producer's connection metadata states (origin top-left, x right, y down). The kernel's yPos
// points to larger y, so south is yPos.
export const directions: readonly (readonly [Edge, Direction])[] = [['east', 'xPos'], ['west', 'xNeg'], ['south', 'yPos'], ['north', 'yNeg']];

/** A failed solve: the kernel's status (contradiction, exhausted or invalid), its diagnostic and its stats. */
export class WfcFailure extends Error {
  override readonly name = 'WfcFailure';
  constructor(readonly status: 'contradiction' | 'exhausted' | 'invalid', message: string, readonly response: KernelResponse) {
    super(message);
  }
}

/** The kernel's tile id for a piece: its four port bits (north, east, south, west) read as a binary number. */
export const kernelTileId = (connection: Pick<Connection, 'code'>) => Number.parseInt(connection.code, 2);

/** The edges of cell (x, y) that face out of a `width` x `height` grid. */
export function outwardEdges(x: number, y: number, width: number, height: number): Edge[] {
  const outward: Record<Edge, boolean> = { north: y === 0, east: x === width - 1, south: y === height - 1, west: x === 0 };
  return (['north', 'east', 'south', 'west'] as const).filter(edge => outward[edge]);
}

/**
 * The kernel request for a layout. `pieces` are the producer's tiles as `{ id, ref, connection }`, where
 * `connection` is what `readFieldPathConnection(ref)` returned; `canConnect(a, b, edge)` is the producer's
 * `canConnectFieldPaths`. Adjacency covers every ordered pair of selected pieces in all four directions. Border cells
 * get fixed domains of the selected pieces whose outward ports are closed ("field"); a pin narrows its cell to one
 * piece and must itself keep the boundary closed.
 */
export function kernelRequest<Ref>(settings: LayoutSettings, pieces: readonly Piece<Ref>[], canConnect: (a: Ref, b: Ref, edge: Edge) => boolean): KernelRequest {
  const byId = new Map<string, Piece<Ref>>();
  for (const piece of pieces) {
    if (piece.connection?.id !== piece.id || byId.has(piece.id)) throw new Error('The field-path family lists ' + piece.id + ' inconsistently');
    byId.set(piece.id, piece);
  }
  const selected = Object.entries(settings.weights).filter(([, weight]) => weight > 0).map(([id, weight]) => {
    const piece = byId.get(id);
    if (!piece) throw new Error(`The field-path family has no piece ${id}`);
    return { ...piece, weight, kernelId: kernelTileId(piece.connection) };
  }).sort((a, b) => a.kernelId - b.kernelId);
  const adjacency: KernelRequest['adjacency'] = [];
  for (const from of selected) for (const to of selected) for (const [edge, direction] of directions) {
    if (canConnect(from.ref, to.ref, edge)) adjacency.push({ from: from.kernelId, direction, to: to.kernelId });
  }
  const pins = new Map(settings.pins.map(pin => [`${pin.x},${pin.y}`, pin]));
  const fixed: KernelRequest['fixed'] = [];
  for (let y = 0; y < settings.height; y++) for (let x = 0; x < settings.width; x++) {
    const outward = outwardEdges(x, y, settings.width, settings.height);
    const pin = pins.get(`${x},${y}`);
    if (pin) {
      const piece = selected.find(candidate => candidate.id === pin.tile);
      if (!piece) throw new Error(`Pin ${pin.tile} at (${x}, ${y}) is not among the selected pieces`);
      const open = outward.filter(edge => piece.connection.ports[edge] !== 'field');
      if (open.length) throw new Error(`Pin ${pin.tile} at (${x}, ${y}) opens its ${open.join(' and ')} edge across the closed boundary`);
      fixed.push({ x, y, tiles: [piece.kernelId] });
    } else if (outward.length) {
      const closed = selected.filter(piece => outward.every(edge => piece.connection.ports[edge] === 'field'));
      if (!closed.length) throw new Error(`No selected piece keeps the ${outward.join(' and ')} border closed at (${x}, ${y})`);
      if (closed.length < selected.length) fixed.push({ x, y, tiles: closed.map(piece => piece.kernelId) });
    }
  }
  return {
    schema: kernelSchema, width: settings.width, height: settings.height, seed: String(settings.seed),
    limits: { maxAttempts: settings.maxAttempts, maxPropagationSteps: settings.maxPropagationSteps },
    tiles: selected.map(piece => ({ id: piece.kernelId, weight: piece.weight })), adjacency, fixed,
  };
}

const describeStats = (stats: SolverStats) => `${stats.attempts} attempt${stats.attempts === 1 ? '' : 's'}, ${stats.propagationSteps} propagation steps`;

const statNames = ['attempts', 'failedAttempts', 'observations', 'propagationSteps', 'removals'] as const;
const hasStats = (response: KernelResponse): response is KernelResponse & { stats: SolverStats } =>
  statNames.every(key => Number.isSafeInteger(response.stats?.[key]));

/** The solved grid as rows of piece ids, or a WfcFailure with the kernel's diagnostic. */
export function readKernelResponse(response: KernelResponse, request: Pick<KernelRequest, 'width' | 'height' | 'tiles'>): string[][] {
  return readSolution(response, request).grid;
}

function readSolution(response: KernelResponse, request: Pick<KernelRequest, 'width' | 'height' | 'tiles'>): Solution {
  if (response?.schema !== kernelSchema) throw new Error('The WFC kernel answered with an unknown schema');
  if (response.status === 'invalid') {
    throw new WfcFailure('invalid', `The WFC kernel rejected the request (${response.error?.code}): ${response.error?.message}`, response);
  }
  if (!hasStats(response)) throw new Error('The WFC kernel answered without solver stats');
  const { stats, tiles } = response;
  if (response.status === 'contradiction') {
    throw new WfcFailure('contradiction', `No layout exists: the WFC kernel proved a contradiction at cell (${response.cell?.x}, ${response.cell?.y}) ` +
      `from the pins, the closed boundary and the tile rules alone, before any random choice (${describeStats(stats)}).`, response);
  }
  if (response.status === 'exhausted') {
    throw new WfcFailure('exhausted', `The WFC kernel exhausted its ${response.exhaustedBy} budget (${describeStats(stats)}) without finding a layout. ` +
      'This does not prove that none exists: raise the solver budget or try another seed.', response);
  }
  if (response.status !== 'solved') throw new Error('The WFC kernel answered with an unknown status: ' + response.status);
  const allowed = new Set(request.tiles.map(tile => tile.id));
  if (response.width !== request.width || response.height !== request.height || !Array.isArray(tiles) ||
      tiles.length !== request.width * request.height || !tiles.every(id => allowed.has(id))) {
    throw new Error('The WFC kernel returned a grid that does not match the request');
  }
  const grid = Array.from({ length: request.height }, (_, y) =>
    tiles.slice(y * request.width, (y + 1) * request.width).map(id => 'path.' + id.toString(2).padStart(4, '0')));
  return { response, grid };
}

/** Run the `wfc-simple-tiled` binary on one request: the solved response and its grid, or a WfcFailure. */
export async function runKernel(binary: string, request: KernelRequest, { signal }: RunOptions = {}): Promise<Solution> {
  signal?.throwIfAborted();
  const child = Bun.spawn([binary], { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' });
  const stop = () => child.kill('SIGKILL');
  signal?.addEventListener('abort', stop, { once: true });
  child.stdin.write(JSON.stringify(request));
  child.stdin.end();
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
    .finally(() => signal?.removeEventListener('abort', stop));
  signal?.throwIfAborted();
  let response: KernelResponse;
  try { response = JSON.parse(stdout); } catch {
    throw new Error(`wfc-simple-tiled exited with ${code} without a response${stderr.trim() ? ': ' + stderr.trim() : ''}`);
  }
  if (code !== (response?.status === 'invalid' ? 2 : 0)) throw new Error(`wfc-simple-tiled exited with ${code} for status ${response?.status}`);
  return readSolution(response, request);
}

/** The kernel binary's digest and the rust-kernels revision of the checkout it was built in. */
export async function kernelIdentity(binary: string) {
  const bytes = await readFile(binary).catch((error: NodeJS.ErrnoException) => {
    throw new Error(`The WFC kernel ${binary} is missing (${error.code}). Build it in rust-kernels with cargo build --release -p rust-kernels-wfc-json, or pass --wfc-kernel.`);
  });
  return { binary, sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, schema: kernelSchema, ...checkoutRevision(dirname(binary)) };
}
