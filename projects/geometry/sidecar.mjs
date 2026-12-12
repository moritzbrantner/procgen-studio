// Reads Asset Tooling's geometry sidecars for drawing: the point cloud as points and every curve as the polyline Blender
// evaluates. Pure and shared by the viewer (in the browser), the adapter and the tests. The format and its full
// validation belong to the producer (parseGeometrySidecar); this module checks only what drawing relies on, so a
// malformed sidecar is refused rather than drawn wrongly. v2 (asset-tooling#1106) carries every curve's evaluated
// polyline in `curves.evaluated`, which is drawn as it is; v1, which older runs and the committed fixtures use, is
// evaluated here.

/** The sidecar schemas this module reads: v2, which the producer writes, and v1. */
export const sidecarSchemas = ['geometry-nodes-sidecar-v2', 'geometry-nodes-sidecar-v1'];
const curveTypes = ['CATMULL_ROM', 'POLY', 'BEZIER', 'NURBS'];
const vectorHandle = 2;

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const finite = value => typeof value === 'number' && Number.isFinite(value);

function numbers(value, length, label) {
  if (!Array.isArray(value) || value.length !== length || !value.every(finite)) throw new Error(`${label} must hold ${length} finite numbers`);
  return value;
}

function attribute(list, name, size, count, label) {
  const found = Array.isArray(list) ? list.find(entry => entry?.name === name) : undefined;
  if (!found) return undefined;
  return numbers(found.data, size * count, `${label} ${name}`);
}

const point = (positions, index) => [positions[3 * index], positions[3 * index + 1], positions[3 * index + 2]];

// Blender's Catmull-Rom basis (blenkernel curve_catmull_rom.cc): a uniform spline through every control point.
function catmullRom(a, b, c, d, t) {
  const s = 1 - t;
  const w = [-t * s * s, 2 + t * t * (3 * t - 5), 2 + s * s * (3 * s - 5), -s * t * t].map(v => v / 2);
  return [0, 1, 2].map(axis => w[0] * a[axis] + w[1] * b[axis] + w[2] * c[axis] + w[3] * d[axis]);
}

function bezier(p0, p1, p2, p3, t) {
  const s = 1 - t;
  return [0, 1, 2].map(axis => s * s * s * p0[axis] + 3 * s * s * t * p1[axis] + 3 * s * t * t * p2[axis] + t * t * t * p3[axis]);
}

function evaluateCatmullRom(points, cyclic, resolution) {
  const n = points.length;
  if (n === 1) return [points[0]];
  const at = i => cyclic ? points[(i + n) % n] : points[Math.min(Math.max(i, 0), n - 1)];
  const segments = cyclic ? n : n - 1;
  const result = [];
  for (let segment = 0; segment < segments; segment += 1) {
    for (let step = 0; step < resolution; step += 1) {
      result.push(catmullRom(at(segment - 1), at(segment), at(segment + 1), at(segment + 2), step / resolution));
    }
  }
  if (!cyclic) result.push(points[n - 1]);
  return result;
}

function evaluateBezier(points, cyclic, resolution, left, right, leftTypes, rightTypes) {
  const n = points.length;
  if (n === 1) return [points[0]];
  const segments = cyclic ? n : n - 1;
  const result = [];
  for (let segment = 0; segment < segments; segment += 1) {
    const next = (segment + 1) % n;
    // Blender evaluates a segment between two vector handles as a straight line: one point.
    if (rightTypes?.[segment] === vectorHandle && leftTypes?.[next] === vectorHandle) { result.push(points[segment]); continue; }
    for (let step = 0; step < resolution; step += 1) {
      result.push(bezier(points[segment], right[segment], left[next], points[next], step / resolution));
    }
  }
  if (!cyclic) result.push(points[n - 1]);
  return result;
}

/**
 * Every curve of a sidecar as a polyline in glTF's frame: `{ type, cyclic, points: [[x, y, z], …], evaluated }`.
 * A v2 sidecar's `curves.evaluated` is used as it is, for every curve type. Without it (v1), Catmull-Rom and Bezier
 * curves are evaluated as Blender evaluates them (at each curve's resolution), poly curves are their points, and NURBS
 * curves are drawn as their control polygon (`evaluated: false`). A cyclic curve does not repeat its start.
 */
export function curvePolylines(sidecar) {
  const curves = sidecar?.curves;
  if (curves === null || curves === undefined) return [];
  if (!isObject(curves) || !Number.isSafeInteger(curves.count) || !Number.isSafeInteger(curves.pointCount)) throw new Error('The sidecar has invalid curves');
  const { count, pointCount } = curves;
  const offsets = numbers(curves.offsets, count + 1, 'Curve offsets');
  if (offsets[0] !== 0 || offsets[count] !== pointCount || offsets.some((v, i) => !Number.isSafeInteger(v) || (i > 0 && v <= offsets[i - 1]))) {
    throw new Error('Curve offsets must rise from 0 to the point count');
  }
  const positions = numbers(curves.positions, pointCount * 3, 'Curve positions');
  if (!Array.isArray(curves.types) || curves.types.length !== count || !curves.types.every(type => curveTypes.includes(type))) throw new Error('Curve types are invalid');
  if (!Array.isArray(curves.cyclic) || curves.cyclic.length !== count) throw new Error('Curve cyclic flags are invalid');
  const resolution = numbers(curves.resolution, count, 'Curve resolution');
  if (curves.evaluated !== undefined) {
    // v2: the polylines Blender evaluated (NURBS included), curve i from offsets[i] to offsets[i + 1] − 1.
    const evaluated = curves.evaluated;
    if (!isObject(evaluated) || !Number.isSafeInteger(evaluated.pointCount) || evaluated.pointCount < 0) throw new Error('The sidecar has invalid evaluated curves');
    const ends = numbers(evaluated.offsets, count + 1, 'Evaluated curve offsets');
    if (ends[0] !== 0 || ends[count] !== evaluated.pointCount || ends.some((v, i) => !Number.isSafeInteger(v) || (i > 0 && v < ends[i - 1]))) {
      throw new Error('Evaluated curve offsets must rise from 0 to the evaluated point count');
    }
    const at = numbers(evaluated.positions, evaluated.pointCount * 3, 'Evaluated curve positions');
    return Array.from({ length: count }, (_, curve) => ({
      type: curves.types[curve], cyclic: curves.cyclic[curve] === true, evaluated: true,
      points: Array.from({ length: ends[curve + 1] - ends[curve] }, (_, i) => point(at, ends[curve] + i)),
    }));
  }
  const left = attribute(curves.pointAttributes, 'handle_left', 3, pointCount, 'Curve point attribute');
  const right = attribute(curves.pointAttributes, 'handle_right', 3, pointCount, 'Curve point attribute');
  const leftTypes = attribute(curves.pointAttributes, 'handle_type_left', 1, pointCount, 'Curve point attribute');
  const rightTypes = attribute(curves.pointAttributes, 'handle_type_right', 1, pointCount, 'Curve point attribute');
  return Array.from({ length: count }, (_, curve) => {
    const start = offsets[curve], end = offsets[curve + 1];
    const indices = Array.from({ length: end - start }, (_, i) => start + i);
    const points = indices.map(index => point(positions, index));
    const type = curves.types[curve], cyclic = curves.cyclic[curve] === true;
    const steps = Math.max(1, resolution[curve]);
    if (type === 'CATMULL_ROM') return { type, cyclic, evaluated: true, points: evaluateCatmullRom(points, cyclic, steps) };
    if (type === 'BEZIER') {
      if (!left || !right) throw new Error('A Bezier curve needs handle_left and handle_right');
      return { type, cyclic, evaluated: true, points: evaluateBezier(points, cyclic, steps,
        indices.map(index => point(left, index)), indices.map(index => point(right, index)),
        leftTypes && indices.map(index => leftTypes[index]), rightTypes && indices.map(index => rightTypes[index])) };
    }
    return { type, cyclic, evaluated: type === 'POLY', points };
  });
}

/** The point cloud's positions as `[[x, y, z], …]` in glTF's frame (empty without a point cloud). */
export function cloudPoints(sidecar) {
  const cloud = sidecar?.pointCloud;
  if (cloud === null || cloud === undefined) return [];
  if (!isObject(cloud) || !Number.isSafeInteger(cloud.count) || cloud.count < 0) throw new Error('The sidecar has an invalid point cloud');
  const positions = numbers(cloud.positions, cloud.count * 3, 'Point positions');
  return Array.from({ length: cloud.count }, (_, index) => point(positions, index));
}

/** What a sidecar's geometry holds, for labels: `mesh 1168 points, 2332 triangles · 248 points · 1 curve (73 points)`. */
export function describeGeometry(sidecar) {
  if (!isObject(sidecar) || !sidecarSchemas.includes(sidecar.schema)) throw new Error(`Expected a ${sidecarSchemas.join(' or ')} sidecar`);
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const parts = [];
  if (sidecar.mesh) parts.push(`mesh: ${plural(sidecar.mesh.points, 'vertex').replace('vertexs', 'vertices')}, ${plural(sidecar.mesh.triangles, 'triangle')}`);
  if (sidecar.instances) parts.push(plural(sidecar.instances.count, 'instance'));
  if (sidecar.pointCloud) parts.push(`point cloud: ${plural(sidecar.pointCloud.count, 'point')}`);
  if (sidecar.curves) parts.push(`${plural(sidecar.curves.count, 'curve')} (${plural(sidecar.curves.pointCount, 'control point')})`);
  return parts.length ? parts.join(' · ') : 'empty geometry';
}
