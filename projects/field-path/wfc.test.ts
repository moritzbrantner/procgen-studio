// Host tests for the adapter's own boundary: settings, the kernel request built from connection metadata, and how the
// kernel's answers become a grid or a failure. They use connection descriptions written from the field-path spec
// (docs/field-path-tiles.md in Asset Tooling), not the producer; test/field-path.integration.ts runs the real one.
import { describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { SavedFile } from '../../test/graph.ts';
import { defaultWeights, familySettings, layoutSettings, nodeTemplates, pieceIds, type LayoutSettings } from './catalog.ts';
import { kernelRequest, kernelSchema, kernelTileId, outwardEdges, readKernelResponse, WfcFailure, type Connection, type Edge, type KernelRequest, type KernelResponse } from './wfc.ts';

const edges: Edge[] = ['north', 'east', 'south', 'west'];
const opposite: Record<Edge, Edge> = { north: 'south', east: 'west', south: 'north', west: 'east' };
type Ref = { fixture: string; connection: Connection };
const piece = (id: string) => {
  const code = id.slice(5);
  const connection = { schema: 'field-path-connection-v1', id, code, ports: Object.fromEntries(edges.map((edge, i) => [edge, code[i] === '1' ? 'path' : 'field'])) as Connection['ports'] };
  return { id, ref: { fixture: id, connection }, connection };
};
const family = pieceIds.map(piece);
const calls: Edge[] = [];
const canConnect = (a: Ref, b: Ref, edge: Edge) => {
  calls.push(edge);
  return a.connection.ports[edge] === b.connection.ports[opposite[edge]];
};
const settings = (overrides = {}) => layoutSettings({ width: 6, height: 5, seed: 7, weights: defaultWeights, pins: [{ x: 2, y: 2, tile: 'path.1111' }],
  maxAttempts: 64, maxPropagationSteps: 1_000_000, ...overrides });
const fixedAt = (request: KernelRequest, x: number, y: number) => request.fixed.find(cell => cell.x === x && cell.y === y)?.tiles;
const ports = (id: number) => family[id]!.connection.ports;

describe('kernel request', () => {
  test('stable kernel ids are the pieces\' port bits', () => {
    expect(family.map(item => kernelTileId(item.connection))).toEqual([...Array(16).keys()]);
    expect(kernelTileId(piece('path.1000').connection)).toBe(8);
    expect(outwardEdges(0, 0, 6, 5)).toEqual(['north', 'west']);
    expect(outwardEdges(5, 4, 6, 5)).toEqual(['east', 'south']);
    expect(outwardEdges(2, 2, 6, 5)).toEqual([]);
    expect(outwardEdges(0, 0, 1, 1)).toEqual(['north', 'east', 'south', 'west']);
  });

  test('carries the dimensions, the seed as a decimal string, the budget and the selected weights', () => {
    const request = kernelRequest(settings({ seed: Number.MAX_SAFE_INTEGER }), family, canConnect);
    expect(request.schema).toBe(kernelSchema);
    expect([request.width, request.height]).toEqual([6, 5]);
    expect(request.seed).toBe('9007199254740991');
    expect(request.limits).toEqual({ maxAttempts: 64, maxPropagationSteps: 1_000_000 });
    expect(request.tiles).toEqual(pieceIds.map((id, index) => ({ id: index, weight: defaultWeights[id]! })));
  });

  test('derives adjacency in all four directions from canConnect, without rotating any piece', () => {
    calls.length = 0;
    const request = kernelRequest(settings(), family, canConnect);
    expect(new Set(calls)).toEqual(new Set(edges));
    expect(calls).toHaveLength(16 * 16 * 4);
    // Every allowed pair agrees on the shared edge; half of all ordered pairs per direction do.
    expect(request.adjacency).toHaveLength(16 * 16 * 4 / 2);
    const edgeOf = { xPos: 'east', xNeg: 'west', yPos: 'south', yNeg: 'north' } as const;
    for (const rule of request.adjacency) expect(ports(rule.from)[edgeOf[rule.direction]]).toBe(ports(rule.to)[opposite[edgeOf[rule.direction]]]);
    expect(request.adjacency).toContainEqual({ from: 0b0100, direction: 'xPos', to: 0b0001 });
    expect(request.adjacency).not.toContainEqual({ from: 0b0100, direction: 'xPos', to: 0b0000 });
    // y runs down: south of a piece is the kernel's yPos.
    expect(request.adjacency).toContainEqual({ from: 0b0010, direction: 'yPos', to: 0b1000 });
    expect(request.adjacency).not.toContainEqual({ from: 0b0010, direction: 'yPos', to: 0b0000 });
    expect(request.adjacency).toContainEqual({ from: 0b0010, direction: 'yNeg', to: 0b0000 });
    expect(request.adjacency).toContainEqual({ from: 0b1000, direction: 'yNeg', to: 0b0010 });
    // Pieces keep their identity: a piece is never offered under another piece's id.
    expect(new Set(request.adjacency.flatMap(rule => [rule.from, rule.to]))).toEqual(new Set(request.tiles.map(tile => tile.id)));
  });

  test('closes the boundary with fixed domains on border cells only', () => {
    const request = kernelRequest(settings({ pins: [] }), family, canConnect);
    expect(fixedAt(request, 0, 0)).toEqual([0b0000, 0b0010, 0b0100, 0b0110]);
    expect(fixedAt(request, 5, 4)).toEqual([0b0000, 0b0001, 0b1000, 0b1001]);
    for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) {
      const outward = outwardEdges(x, y, 6, 5);
      const domain = fixedAt(request, x, y);
      if (!outward.length) { expect(domain).toBeUndefined(); continue; }
      expect(domain).toEqual([...Array(16).keys()].filter(id => outward.every(edge => ports(id)[edge] === 'field')));
    }
    expect(request.fixed).toHaveLength(2 * 6 + 2 * 3);
  });

  test('pins an interior cell to one piece and keeps a border pin only if it stays closed', () => {
    const interior = kernelRequest(settings(), family, canConnect);
    expect(fixedAt(interior, 2, 2)).toEqual([0b1111]);
    const border = kernelRequest(settings({ pins: [{ x: 0, y: 2, tile: 'path.1010' }] }), family, canConnect);
    expect(fixedAt(border, 0, 2)).toEqual([0b1010]);
    expect(() => kernelRequest(settings({ pins: [{ x: 0, y: 2, tile: 'path.0101' }] }), family, canConnect))
      .toThrow('Pin path.0101 at (0, 2) opens its west edge across the closed boundary');
    expect(() => kernelRequest(settings({ pins: [{ x: 5, y: 0, tile: 'path.1100' }] }), family, canConnect))
      .toThrow('opens its north and east edge');
  });

  test('leaves zero-weight pieces out of the tiles, the rules and the border domains', () => {
    const weights = { 'path.0000': 5, 'path.0101': 2, 'path.1010': 2, 'path.0110': 1 };
    const request = kernelRequest(settings({ weights, pins: [] }), family, canConnect);
    expect(request.tiles).toEqual([{ id: 0, weight: 5 }, { id: 5, weight: 2 }, { id: 6, weight: 1 }, { id: 10, weight: 2 }]);
    expect(request.adjacency.every(rule => [0, 5, 6, 10].includes(rule.from) && [0, 5, 6, 10].includes(rule.to))).toBe(true);
    expect(fixedAt(request, 0, 0)).toEqual([0, 6]);
    expect(fixedAt(request, 1, 0)).toEqual([0, 5, 6]);
  });

  test('refuses a selection that cannot close the border or that the family does not hold', () => {
    expect(() => kernelRequest(settings({ weights: { 'path.1111': 1 }, pins: [] }), family, canConnect))
      .toThrow('No selected piece keeps the north and west border closed at (0, 0)');
    expect(() => kernelRequest(settings(), family.slice(1), canConnect)).toThrow('has no piece path.0000');
    const forged = family.map(item => item.id === 'path.0001' ? { ...item, connection: family[2]!.connection } : item);
    expect(() => kernelRequest(settings(), forged, canConnect)).toThrow(/inconsistently/);
  });
});

describe('kernel response', () => {
  const request = { width: 3, height: 2, tiles: [{ id: 0, weight: 1 }, { id: 5, weight: 1 }] };
  const stats = { attempts: 1, failedAttempts: 0, observations: 3, propagationSteps: 40, removals: 9 };
  const answer = (body: Omit<KernelResponse, 'schema'>) => ({ schema: kernelSchema, ...body });

  test('turns a solved row-major grid into rows of piece ids', () => {
    expect(readKernelResponse(answer({ status: 'solved', width: 3, height: 2, tiles: [0, 5, 0, 5, 0, 5], stats }), request))
      .toEqual([['path.0000', 'path.0101', 'path.0000'], ['path.0101', 'path.0000', 'path.0101']]);
  });

  test('reports a contradiction with its cell and never returns a grid', () => {
    const error = (() => { try { readKernelResponse(answer({ status: 'contradiction', cell: { x: 2, y: 1 }, stats: { ...stats, attempts: 0 } }), request); } catch (e) { return e; } })() as WfcFailure;
    expect(error).toBeInstanceOf(WfcFailure);
    expect(error.status).toBe('contradiction');
    expect(error.message).toContain('contradiction at cell (2, 1)');
    expect(error.response.stats!.propagationSteps).toBe(40);
  });

  test('reports an exhausted budget as exhausted, not as a proof or a layout', () => {
    for (const by of ['attempts', 'propagationSteps']) {
      const error = (() => { try { readKernelResponse(answer({ status: 'exhausted', exhaustedBy: by, stats }), request); } catch (e) { return e; } })() as WfcFailure;
      expect(error).toBeInstanceOf(WfcFailure);
      expect(error.status).toBe('exhausted');
      expect(error.message).toContain(`exhausted its ${by} budget`);
      expect(error.message).toContain('does not prove');
      expect(error.message).not.toContain('contradiction');
    }
  });

  test('reports an invalid request with the kernel\'s code', () => {
    expect(() => readKernelResponse(answer({ status: 'invalid', error: { code: 'zeroWeight', message: 'tile 3 has weight 0' } }), request))
      .toThrow('The WFC kernel rejected the request (zeroWeight): tile 3 has weight 0');
  });

  test('rejects answers that do not match the request', () => {
    expect(() => readKernelResponse(answer({ status: 'solved', width: 2, height: 2, tiles: [0, 0, 0, 0], stats }), request)).toThrow(/does not match/);
    expect(() => readKernelResponse(answer({ status: 'solved', width: 3, height: 2, tiles: [0, 5, 0, 5, 0, 9], stats }), request)).toThrow(/does not match/);
    expect(() => readKernelResponse(answer({ status: 'solved', width: 3, height: 2, tiles: [0, 0, 0, 0, 0, 0] }), request)).toThrow(/stats/);
    expect(() => readKernelResponse({ schema: 'other', status: 'solved' }, request)).toThrow(/schema/);
    expect(() => readKernelResponse(answer({ status: 'maybe', stats }), request)).toThrow(/unknown status/);
  });
});

describe('settings', () => {
  test('accepts the defaults and the saved workflow', async () => {
    const saved: SavedFile = JSON.parse(await readFile(join(import.meta.dir, 'workflow.json'), 'utf8'));
    const templates = new Map(nodeTemplates.map(template => [template.kind, template]));
    for (const node of saved.document.nodes) {
      expect(node.inputs).toEqual(templates.get(node.kind)!.inputs);
      expect(node.outputs).toEqual(templates.get(node.kind)!.outputs);
    }
    const layout = saved.document.nodes.find(node => node.kind === 'field-path.wfc')!;
    expect(layoutSettings(layout.data)).toEqual(layout.data as LayoutSettings);
    expect(familySettings(saved.document.nodes.find(node => node.kind === 'field-path.family')!.data)).toEqual({ variant: 'farm-track' });
  });

  test.each([
    [{ width: 0 }, 'Width must be a whole number from 1 to 32'],
    [{ height: 33 }, 'Height must be a whole number from 1 to 32'],
    [{ seed: -1 }, 'Layout seed must be'],
    [{ seed: 1.5 }, 'Layout seed must be'],
    [{ colour: 'red' }, 'no setting called colour'],
    [{ weights: { 'path.2222': 1 } }, 'path.2222 is not a field-path piece'],
    [{ weights: { 'path.0000': 0 } }, 'at least one piece a positive weight'],
    [{ weights: { 'path.0000': -1 } }, 'The weight of path.0000'],
    [{ pins: [{ x: 6, y: 0, tile: 'path.0000' }] }, 'Pin 1 x must be a whole number from 0 to 5'],
    [{ pins: [{ x: 1, y: 1, tile: 'path.1111' }], weights: { 'path.0000': 1 } }, 'path.1111 has no weight'],
    [{ pins: [{ x: 1, y: 1, tile: 'path.0000' }, { x: 1, y: 1, tile: 'path.0000' }] }, 'cell (1, 1) is pinned twice'],
    [{ pins: [{ x: 1, y: 1, tile: 'path.0000', rotate: 1 }] }, 'no setting called rotate'],
    [{ pins: {} }, 'Pinned cells must be a list'],
    [{ maxAttempts: 0 }, 'Attempts must be'],
    [{ maxPropagationSteps: 0 }, 'Propagation steps must be'],
  ])('rejects %j', (override, message) => {
    expect(() => settings(override)).toThrow(message);
  });

  test('rejects an unknown appearance', () => {
    expect(() => familySettings({ variant: 'swamp' })).toThrow('Choose a field-path appearance');
    expect(() => familySettings({ variant: 'farm-track', size: 9 })).toThrow('no setting called size');
  });
});
