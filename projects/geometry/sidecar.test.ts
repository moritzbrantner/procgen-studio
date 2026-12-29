// Sidecar reading for the viewer (no Blender, no producer): curves become the polylines Blender evaluates, point clouds
// become points, and malformed sidecars are refused instead of drawn.
import { expect, test } from 'bun:test';
import type { Sidecar } from './contract.ts';
import { cloudPoints, curvePolylines, describeGeometry, type Polyline } from './sidecar.ts';

const fixture = await Bun.file(new URL('./fixtures/arch-curve.geometry.json', import.meta.url)).json();
const near = (actual: readonly number[] | undefined, expected: readonly number[], digits = 5) => actual!.forEach((value, index) => expect(value).toBeCloseTo(expected[index]!, digits));
// The fields are loose, because half of these sidecars are wrong on purpose.
const sidecar = (curves: Partial<Record<keyof NonNullable<Sidecar['curves']>, unknown>> | null) => ({ schema: 'geometry-nodes-sidecar-v1', socket: 'Curve', frame: 'gltf', glb: { sha256: '0'.repeat(64), byteLength: 1 },
  mesh: null, instances: null, pointCloud: null, curves }) as unknown as Sidecar;
const curves = (fields = {}) => ({ count: 1, pointCount: 3, offsets: [0, 3], types: ['POLY'], cyclic: [false], resolution: [4],
  positions: [0, 0, 0, 1, 0, 0, 1, 1, 0], pointAttributes: [], curveAttributes: [], ...fields });

test('evaluates the starter arch (Catmull-Rom) at the points Blender 5.3.0 evaluates', () => {
  const [arch] = curvePolylines(fixture) as [Polyline];
  expect(arch.type).toBe('CATMULL_ROM');
  expect(arch.evaluated).toBe(true);
  // Six segments at resolution 12, plus the end point of an open curve.
  expect(arch.points).toHaveLength(73);
  near(arch.points[0], [-1.5, 0, 0]);
  near(arch.points[72], [1.5, 0, 0]);
  // Every 12th point is a control point: the spline passes through them.
  for (let i = 0; i < 7; i += 1) near(arch.points[12 * i], fixture.curves.positions.slice(3 * i, 3 * i + 3));
  // Reference points: the ring centres of Asset Tooling's Curve to Mesh tube (Resolution 3, Radius 0.001) built from
  // this sidecar by the pinned Blender 5.3.0, so the viewer draws the curve the next group actually swept.
  const blender = { 1: [-1.491397, 0.036881, 0], 6: [-1.433834, 0.340685, 0], 13: [-1.266111, 0.803897, 0],
    30: [-0.38756, 1.446394, 0], 47: [0.694536, 1.329251, 0], 71: [1.491397, 0.036881, 0] };
  for (const [index, point] of Object.entries(blender)) near(arch.points[Number(index)], point, 5);
});

test('poly curves keep their points; cyclic curves wrap; NURBS curves are drawn as their control polygon', () => {
  expect(curvePolylines(sidecar(curves()))).toEqual([{ type: 'POLY', cyclic: false, evaluated: true, points: [[0, 0, 0], [1, 0, 0], [1, 1, 0]] }]);
  const loop = curvePolylines(sidecar(curves({ types: ['CATMULL_ROM'], cyclic: [true], resolution: [2] })))[0]!;
  expect(loop.points).toHaveLength(6);
  near(loop.points[0], [0, 0, 0]);
  near(loop.points[2], [1, 0, 0]);
  near(loop.points[4], [1, 1, 0]);
  const nurbs = curvePolylines(sidecar(curves({ types: ['NURBS'] })))[0]!;
  expect(nurbs.evaluated).toBe(false);
  expect(nurbs.points).toEqual([[0, 0, 0], [1, 0, 0], [1, 1, 0]]);
  const two = sidecar(curves({ count: 2, pointCount: 3, offsets: [0, 1, 3], types: ['POLY', 'POLY'], cyclic: [false, false], resolution: [1, 1] }));
  expect(curvePolylines(two).map(curve => curve.points.length)).toEqual([1, 2]);
});

test('evaluates Bezier segments from their handles, and a segment between two vector handles as one point', () => {
  const handles = { pointAttributes: [
    { name: 'handle_left', domain: 'POINT', type: 'FLOAT_VECTOR', data: [0, 0, 0, 0, 1, 0, 1, 1, 0] },
    { name: 'handle_right', domain: 'POINT', type: 'FLOAT_VECTOR', data: [0, 1, 0, 1, 0, 0, 1, 1, 0] },
  ] };
  const bezier = curvePolylines(sidecar(curves({ types: ['BEZIER'], positions: [0, 0, 0, 1, 1, 0, 2, 0, 0], ...handles })))[0]!;
  expect(bezier.points).toHaveLength(9);
  // The midpoint of the first segment: (P0 + 3·H0r + 3·H1l + P1) / 8.
  near(bezier.points[2], [(0 + 0 + 0 + 1) / 8, (0 + 3 + 3 + 1) / 8, 0]);
  near(bezier.points[8], [2, 0, 0]);
  const vector = { name: 'handle_type_left', domain: 'POINT', type: 'INT8', data: [2, 2, 2] };
  const right = { name: 'handle_type_right', domain: 'POINT', type: 'INT8', data: [2, 2, 2] };
  const straight = curvePolylines(sidecar(curves({ types: ['BEZIER'], ...handles, pointAttributes: [...handles.pointAttributes, vector, right] })))[0]!;
  expect(straight.points).toEqual([[0, 0, 0], [1, 0, 0], [1, 1, 0]]);
  expect(() => curvePolylines(sidecar(curves({ types: ['BEZIER'] })))).toThrow(/handle_left/);
});

test('a v2 sidecar draws each curve as the polyline Blender evaluated, NURBS included; v1 is still evaluated here', () => {
  const v2 = (fields: object): Sidecar => ({ ...sidecar(curves(fields)), schema: 'geometry-nodes-sidecar-v2' });
  // A NURBS curve's control polygon is the three points; Blender evaluated five points on the curve.
  const evaluated = { pointCount: 5, offsets: [0, 5], positions: [0, 0, 0, 0.6, 0.1, 0, 0.9, 0.4, 0, 1, 0.75, 0, 1, 1, 0] };
  const [nurbs] = curvePolylines(v2({ types: ['NURBS'], evaluated }));
  expect(nurbs).toEqual({ type: 'NURBS', cyclic: false, evaluated: true, points: [[0, 0, 0], [0.6, 0.1, 0], [0.9, 0.4, 0], [1, 0.75, 0], [1, 1, 0]] });
  // Negative control: the same curve without `evaluated` (v1) is drawn as its dashed control polygon.
  expect(curvePolylines(sidecar(curves({ types: ['NURBS'] })))[0]).toMatchObject({ evaluated: false, points: [[0, 0, 0], [1, 0, 0], [1, 1, 0]] });
  // Catmull-Rom in v2: the evaluated points are used rather than Studio's own evaluation.
  const [catmull] = curvePolylines(v2({ types: ['CATMULL_ROM'], evaluated: { pointCount: 2, offsets: [0, 2], positions: [0, 0, 0, 5, 5, 5] } })) as [Polyline];
  expect(catmull.points).toEqual([[0, 0, 0], [5, 5, 5]]);
  // Two curves share one evaluated buffer; a cyclic curve does not repeat its start.
  const two = curvePolylines(v2({ count: 2, pointCount: 3, offsets: [0, 1, 3], types: ['POLY', 'POLY'], cyclic: [false, true], resolution: [1, 1],
    evaluated: { pointCount: 3, offsets: [0, 1, 3], positions: [0, 0, 0, 1, 0, 0, 1, 1, 0] } }));
  expect(two.map(curve => [curve.cyclic, curve.points.length])).toEqual([[false, 1], [true, 2]]);
  expect(describeGeometry(v2({}))).toBe('1 curve (3 control points)');
  // The fixture, a v1 sidecar, is still drawn and described.
  expect(curvePolylines(fixture)[0]!.points).toHaveLength(73);
  expect(() => curvePolylines(v2({ evaluated: { pointCount: 2, offsets: [0, 3], positions: [0, 0, 0, 1, 1, 1] } }))).toThrow(/Evaluated curve offsets/);
  expect(() => curvePolylines(v2({ evaluated: { pointCount: 2, offsets: [0, 2], positions: [0, 0, 0] } }))).toThrow(/Evaluated curve positions/);
  expect(() => curvePolylines(v2({ evaluated: [] }))).toThrow(/invalid evaluated curves/);
});

test('reads point clouds and describes what a sidecar carries', () => {
  const cloud = { ...sidecar(null), pointCloud: { count: 2, positions: [0, 1, 2, 3, 4, 5], attributes: [] } };
  expect(cloudPoints(cloud)).toEqual([[0, 1, 2], [3, 4, 5]]);
  expect(cloudPoints(sidecar(null))).toEqual([]);
  expect(curvePolylines(cloud)).toEqual([]);
  expect(describeGeometry(cloud)).toBe('point cloud: 2 points');
  expect(describeGeometry(fixture)).toBe('1 curve (7 control points)');
  expect(describeGeometry({ ...sidecar(null), mesh: { points: 1, faces: 1, triangles: 1 }, instances: { count: 3 } })).toBe('mesh: 1 vertex, 1 triangle · 3 instances');
  expect(describeGeometry(sidecar(null))).toBe('empty geometry');
  expect(() => describeGeometry({ schema: 'other' } as unknown as Sidecar)).toThrow('Expected a geometry-nodes-sidecar-v2 or geometry-nodes-sidecar-v1 sidecar');
});

test('refuses sidecars it would draw wrongly', () => {
  expect(() => curvePolylines(sidecar(curves({ offsets: [0, 2] })))).toThrow(/offsets/);
  expect(() => curvePolylines(sidecar(curves({ positions: [0, 0, 0] })))).toThrow(/positions/);
  expect(() => curvePolylines(sidecar(curves({ types: ['SPLINE'] })))).toThrow(/types/);
  expect(() => curvePolylines(sidecar(curves({ resolution: [] })))).toThrow(/resolution/);
  expect(() => cloudPoints({ pointCloud: { count: 2, positions: [0, 0, 0] } })).toThrow(/positions/);
  expect(() => cloudPoints({ pointCloud: { count: 1, positions: [0, Number.NaN, 0] } })).toThrow(/finite/);
});
