// The adapter between the field-path family and rust-kernels' WFC solver. It translates the producer's connection
// metadata into a `rust-kernels.wfc.simple-tiled.v1` request and runs the `wfc-simple-tiled` process binding. It does
// not solve anything itself: observation, propagation and restarts are the kernel's.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export const kernelSchema = 'rust-kernels.wfc.simple-tiled.v1';
// Image space, as the producer's connection metadata states (origin top-left, x right, y down). The kernel's yPos
// points to larger y, so south is yPos.
export const directions = [['east', 'xPos'], ['west', 'xNeg'], ['south', 'yPos'], ['north', 'yNeg']];

/** A failed solve: the kernel's status (contradiction, exhausted or invalid), its diagnostic and its stats. */
export class WfcFailure extends Error {
  constructor(status, message, response) {
    super(message);
    this.name = 'WfcFailure';
    this.status = status;
    this.response = response;
  }
}

/** The kernel's tile id for a piece: its four port bits (north, east, south, west) read as a binary number. */
export const kernelTileId = connection => Number.parseInt(connection.code, 2);

/** The edges of cell (x, y) that face out of a `width` x `height` grid. */
export function outwardEdges(x, y, width, height) {
  return [y === 0 && 'north', x === width - 1 && 'east', y === height - 1 && 'south', x === 0 && 'west'].filter(Boolean);
}

/**
 * The kernel request for a layout. `pieces` are the producer's tiles as `{ id, ref, connection }`, where
 * `connection` is what `readFieldPathConnection(ref)` returned; `canConnect(a, b, edge)` is the producer's
 * `canConnectFieldPaths`. Adjacency covers every ordered pair of selected pieces in all four directions. Border cells
 * get fixed domains of the selected pieces whose outward ports are closed ("field"); a pin narrows its cell to one
 * piece and must itself keep the boundary closed.
 */
export function kernelRequest(settings, pieces, canConnect) {
  const byId = new Map();
  for (const piece of pieces) {
    if (piece.connection?.id !== piece.id || byId.has(piece.id)) throw new Error('The field-path family lists ' + piece.id + ' inconsistently');
    byId.set(piece.id, piece);
  }
  const selected = Object.entries(settings.weights).filter(([, weight]) => weight > 0).map(([id, weight]) => {
    const piece = byId.get(id);
    if (!piece) throw new Error(`The field-path family has no piece ${id}`);
    return { ...piece, weight, kernelId: kernelTileId(piece.connection) };
  }).sort((a, b) => a.kernelId - b.kernelId);
  const adjacency = [];
  for (const from of selected) for (const to of selected) for (const [edge, direction] of directions) {
    if (canConnect(from.ref, to.ref, edge)) adjacency.push({ from: from.kernelId, direction, to: to.kernelId });
  }
  const pins = new Map(settings.pins.map(pin => [`${pin.x},${pin.y}`, pin]));
  const fixed = [];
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

const describeStats = stats => `${stats.attempts} attempt${stats.attempts === 1 ? '' : 's'}, ${stats.propagationSteps} propagation steps`;

/** The solved grid as rows of piece ids, or a WfcFailure with the kernel's diagnostic. */
export function readKernelResponse(response, request) {
  if (response?.schema !== kernelSchema) throw new Error('The WFC kernel answered with an unknown schema');
  if (response.status === 'invalid') {
    throw new WfcFailure('invalid', `The WFC kernel rejected the request (${response.error?.code}): ${response.error?.message}`, response);
  }
  const stats = response.stats;
  if (!['attempts', 'failedAttempts', 'observations', 'propagationSteps', 'removals'].every(key => Number.isSafeInteger(stats?.[key]))) {
    throw new Error('The WFC kernel answered without solver stats');
  }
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
  if (response.width !== request.width || response.height !== request.height || !Array.isArray(response.tiles) ||
      response.tiles.length !== request.width * request.height || !response.tiles.every(id => allowed.has(id))) {
    throw new Error('The WFC kernel returned a grid that does not match the request');
  }
  return Array.from({ length: request.height }, (_, y) =>
    response.tiles.slice(y * request.width, (y + 1) * request.width).map(id => 'path.' + id.toString(2).padStart(4, '0')));
}

/** Run the `wfc-simple-tiled` binary on one request: the solved response and its grid, or a WfcFailure. */
export async function runKernel(binary, request, { signal } = {}) {
  signal?.throwIfAborted();
  const child = Bun.spawn([binary], { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' });
  const stop = () => child.kill('SIGKILL');
  signal?.addEventListener('abort', stop, { once: true });
  child.stdin.write(JSON.stringify(request));
  child.stdin.end();
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
    .finally(() => signal?.removeEventListener('abort', stop));
  signal?.throwIfAborted();
  let response;
  try { response = JSON.parse(stdout); } catch {
    throw new Error(`wfc-simple-tiled exited with ${code} without a response${stderr.trim() ? ': ' + stderr.trim() : ''}`);
  }
  if (code !== (response?.status === 'invalid' ? 2 : 0)) throw new Error(`wfc-simple-tiled exited with ${code} for status ${response?.status}`);
  return { response, grid: readKernelResponse(response, request) };
}

function git(cwd, args) {
  const result = Bun.spawnSync(['git', ...args], { cwd, stdout: 'pipe', stderr: 'ignore' });
  return result.exitCode === 0 ? result.stdout.toString().trim() : null;
}

/** What identifies a checkout's build: its commit and whether tracked files differ from it. */
export function checkoutRevision(path) {
  const revision = git(path, ['rev-parse', 'HEAD']);
  return { revision, dirty: revision ? git(path, ['status', '--porcelain', '--untracked-files=no']) !== '' : null };
}

/** The kernel binary's digest and the rust-kernels revision of the checkout it was built in. */
export async function kernelIdentity(binary) {
  const bytes = await readFile(binary).catch(error => {
    throw new Error(`The WFC kernel ${binary} is missing (${error.code}). Build it in rust-kernels with cargo build --release -p rust-kernels-wfc-json, or pass --wfc-kernel.`);
  });
  return { binary, sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, schema: kernelSchema, ...checkoutRevision(dirname(binary)) };
}
