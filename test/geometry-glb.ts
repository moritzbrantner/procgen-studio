// A small, independent GLB reader for the Geometry tests: world-space triangles of every mesh primitive (float
// positions, any index type, node TRS or matrix hierarchy). It shares no code with the producer or the viewer, so a
// test can measure output geometry without asking either to certify itself. bakedSurface reads baked maps the same way.
import { PNG } from 'pngjs';

export type Vec3 = [x: number, y: number, z: number];
export type Triangle = [a: Vec3, b: Vec3, c: Vec3];
type Attributes = Record<string, number>;
type TextureSlot = { index: number };
type Primitive = { attributes: Attributes; indices?: number; material?: number; mode?: number };
type Node = {
  name?: string; mesh?: number; children?: number[]; matrix?: number[]; rotation?: number[]; scale?: number[]; translation?: number[];
  extensions?: { EXT_mesh_gpu_instancing?: { attributes: Attributes } };
};
type Material = {
  name?: string; normalTexture?: TextureSlot; extras?: Record<string, unknown>;
  pbrMetallicRoughness: { baseColorFactor?: number[]; roughnessFactor?: number; baseColorTexture?: TextureSlot; metallicRoughnessTexture?: TextureSlot };
};
/** The parts of a GLB's JSON that the tests read. */
export type GltfJson = {
  scene?: number; scenes?: { nodes?: number[] }[]; nodes: Node[]; meshes: { name?: string; primitives: Primitive[] }[]; materials?: Material[];
  accessors: { bufferView: number; byteOffset?: number; componentType: number; count: number; type: string; min?: number[]; max?: number[] }[];
  bufferViews: { byteOffset?: number; byteLength: number; byteStride?: number }[]; textures: { source: number }[]; images: { bufferView: number }[];
};
export type Glb = { json: GltfJson; bin: Uint8Array };

type Components = { new(buffer: ArrayBufferLike): Iterable<number>; readonly BYTES_PER_ELEMENT: number };
const components = new Map<number, Components>([[5121, Uint8Array], [5123, Uint16Array], [5125, Uint32Array], [5126, Float32Array]]);
const sizes = new Map([['SCALAR', 1], ['VEC2', 2], ['VEC3', 3], ['VEC4', 4], ['MAT4', 16]]);

/** An entry the file must have: a reader that measured a missing one as nothing would pass a broken file. */
function at<Value>(list: ArrayLike<Value> | undefined, index: number, what: string): Value {
  const value = list?.[index];
  if (value === undefined) throw new Error(`The GLB has no ${what} ${index}`);
  return value;
}
const vec3 = (value: ArrayLike<number>): Vec3 => [at(value, 0, 'component'), at(value, 1, 'component'), at(value, 2, 'component')];

export function parseGlb(bytes: Uint8Array): Glb {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error('Not a GLB');
  let offset = 12, json: GltfJson | undefined, bin = new Uint8Array();
  while (offset < bytes.byteLength) {
    const length = view.getUint32(offset, true), type = view.getUint32(offset + 4, true);
    const chunk = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(chunk));
    if (type === 0x004e4942) bin = new Uint8Array(chunk);
    offset += 8 + length;
  }
  if (!json) throw new Error('The GLB has no JSON');
  return { json, bin };
}

/** Every element of an accessor as its components: one number for a scalar, sixteen for a matrix. */
export function accessor({ json, bin }: Glb, index: number): number[][] {
  const item = at(json.accessors, index, 'accessor');
  const viewInfo = at(json.bufferViews, item.bufferView, 'buffer view');
  const Type = components.get(item.componentType), size = sizes.get(item.type);
  if (!Type || !size) throw new Error(`Accessor ${index} holds unknown components`);
  const stride = viewInfo.byteStride ?? size * Type.BYTES_PER_ELEMENT;
  const start = bin.byteOffset + (viewInfo.byteOffset ?? 0) + (item.byteOffset ?? 0);
  const values: number[][] = [];
  for (let i = 0; i < item.count; i += 1) {
    values.push([...new Type(bin.buffer.slice(start + i * stride, start + i * stride + size * Type.BYTES_PER_ELEMENT))]);
  }
  return values;
}
/** A scalar accessor as plain numbers, for example indices or a wind weight per vertex. */
export const scalars = (glb: Glb, index: number) => accessor(glb, index).map(element => at(element, 0, 'component'));
const attribute = (glb: Glb, attributes: Attributes, name: string) => {
  const index = attributes[name];
  if (index === undefined) throw new Error('The mesh has no ' + name);
  return accessor(glb, index);
};

const identity = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function multiply(a: readonly number[], b: readonly number[]): number[] {
  return identity().map((_, index) => {
    const c = Math.floor(index / 4), r = index % 4;
    return [0, 1, 2, 3].reduce((sum, k) => sum + at(a, k * 4 + r, 'matrix entry') * at(b, c * 4 + k, 'matrix entry'), 0);
  });
}
function local(node: Node): number[] {
  if (node.matrix) return node.matrix;
  const [x = 0, y = 0, z = 0, w = 1] = node.rotation ?? [];
  const [sx = 1, sy = 1, sz = 1] = node.scale ?? [];
  const [tx = 0, ty = 0, tz = 0] = node.translation ?? [];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}
function apply(matrix: readonly number[], point: ArrayLike<number>): Vec3 {
  const [x, y, z] = vec3(point);
  const row = (r: number) => at(matrix, r, 'matrix entry') * x + at(matrix, 4 + r, 'matrix entry') * y + at(matrix, 8 + r, 'matrix entry') * z + at(matrix, 12 + r, 'matrix entry');
  return [row(0), row(1), row(2)];
}

/** Calls `read` for every node of the default scene with its world transform. */
function visitScene(json: GltfJson, read: (node: Node, world: number[]) => void) {
  const visit = (index: number, parent: number[]) => {
    const node = at(json.nodes, index, 'node');
    const world = multiply(parent, local(node));
    read(node, world);
    for (const child of node.children ?? []) visit(child, world);
  };
  for (const root of json.scenes?.[json.scene ?? 0]?.nodes ?? []) visit(root, identity());
}

/** Every triangle of every mesh in the default scene, in world space: `[[a, b, c], …]` with `[x, y, z]` corners. */
export function glbTriangles(bytes: Uint8Array): Triangle[] {
  return meshTriangles(parseGlb(bytes));
}

export function meshTriangles(glb: Glb): Triangle[] {
  const { json } = glb;
  const triangles: Triangle[] = [];
  visitScene(json, (node, world) => {
    if (node.mesh === undefined || node.extensions?.EXT_mesh_gpu_instancing) return;
    for (const primitive of at(json.meshes, node.mesh, 'mesh').primitives) {
      if ((primitive.mode ?? 4) !== 4) throw new Error('Only triangle primitives are read');
      const positions = attribute(glb, primitive.attributes, 'POSITION').map(p => apply(world, p));
      const indices = primitive.indices === undefined ? positions.map((_, i) => i) : scalars(glb, primitive.indices);
      const corner = (i: number) => at(positions, at(indices, i, 'index'), 'position');
      for (let i = 0; i < indices.length; i += 3) triangles.push([corner(i), corner(i + 1), corner(i + 2)]);
    }
  });
  return triangles;
}

export type Instance = { mesh: number | undefined; translation: Vec3; scale: Vec3; rotation?: number[] };

/**
 * Every EXT_mesh_gpu_instancing instance of the default scene, in world space: `{ mesh, translation, scale }` per
 * instance. Only translation and scale are composed with the node's world transform; the tests read instances that
 * are not rotated, and a rotation (other than identity) is refused rather than misread. With `turned`, each instance
 * also carries its `rotation` as the file stores it (a quaternion `[x, y, z, w]`), for instances that follow a
 * surface's normal; the instancing node must then have no transform of its own.
 */
export function glbInstances(bytes: Uint8Array, { turned = false } = {}): Instance[] {
  const glb = parseGlb(bytes);
  const instances: Instance[] = [];
  visitScene(glb.json, (node, world) => {
    const attributes = node.extensions?.EXT_mesh_gpu_instancing?.attributes;
    if (!attributes) return;
    const translations = attribute(glb, attributes, 'TRANSLATION');
    const scales = attributes.SCALE === undefined ? translations.map(() => [1, 1, 1]) : accessor(glb, attributes.SCALE);
    const rotations = attributes.ROTATION === undefined ? [] : accessor(glb, attributes.ROTATION);
    if (!turned && rotations.some(([x = 0, y = 0, z = 0, w = 1]) => Math.abs(x) + Math.abs(y) + Math.abs(z) > 1e-6 || Math.abs(Math.abs(w) - 1) > 1e-6)) {
      throw new Error('Rotated instances are not read');
    }
    if (turned && world.some((value, i) => Math.abs(value - at(identity(), i, 'matrix entry')) > 1e-9)) {
      throw new Error('Turned instances under a transformed node are not read');
    }
    translations.forEach((translation, i) => instances.push({ mesh: node.mesh, translation: apply(world, translation), scale: vec3(at(scales, i, 'scale')),
      ...(turned ? { rotation: rotations[i] ?? [0, 0, 0, 1] } : {}) }));
  });
  return instances;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** The enclosed volume of a closed triangle mesh (divergence theorem). */
export const meshVolume = (triangles: readonly Triangle[]) => Math.abs(triangles.reduce((sum, [a, b, c]) => sum + dot(a, cross(b, c)) / 6, 0));

export function bounds(points: Iterable<Vec3>): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of points) for (const i of [0, 1, 2] as const) { min[i] = Math.min(min[i], p[i]); max[i] = Math.max(max[i], p[i]); }
  return { min, max };
}

/** The distance from `p` to the closest point of triangle `abc` (Ericson, Real-Time Collision Detection 5.1.5). */
export function pointTriangleDistance(p: Vec3, [a, b, c]: Triangle): number {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  const to = (q: Vec3) => Math.hypot(...sub(p, q));
  const lerp = (x: Vec3, y: Vec3, t: number): Vec3 => [x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t];
  if (d1 <= 0 && d2 <= 0) return to(a);
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return to(b);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return to(lerp(a, b, d1 / (d1 - d3)));
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return to(c);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return to(lerp(a, c, d2 / (d2 - d6)));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return to(lerp(b, c, (d4 - d3) / ((d4 - d3) + (d5 - d6))));
  const denominator = 1 / (va + vb + vc);
  const v = vb * denominator, w = vc * denominator;
  return to([a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w]);
}

const linear = (byte: number) => {
  const value = byte / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};

/**
 * What the baked maps of a one-material mesh show, read where the surface is: the base colour (linear) and roughness
 * texels under every triangle's centroid, weighted by the triangle's area. `spread` is the standard deviation, 0 for a
 * map with one value everywhere.
 */
export function bakedSurface(bytes: Uint8Array) {
  const glb = parseGlb(bytes), { json, bin } = glb;
  const [material, ...others] = json.materials ?? [];
  if (!material || others.length) throw new Error('Expected one baked material');
  const { pbrMetallicRoughness: pbr } = material;
  if ([...(pbr.baseColorFactor ?? []), pbr.roughnessFactor ?? 1].some(factor => factor !== 1)) throw new Error('A baked material keeps its values in its maps');
  const map = (slot: TextureSlot | undefined) => {
    if (!slot) throw new Error('The material has no baked maps');
    const image = at(json.images, at(json.textures, slot.index, 'texture').source, 'image');
    const { byteOffset = 0, byteLength } = at(json.bufferViews, image.bufferView, 'buffer view');
    const png = PNG.sync.read(Buffer.from(bin.subarray(byteOffset, byteOffset + byteLength)));
    const texel = (place: number, size: number) => Math.min(size - 1, Math.max(0, Math.floor(place * size)));
    return (u: number, v: number, channel: number) => at(png.data, 4 * (texel(v, png.height) * png.width + texel(u, png.width)) + channel, 'texel');
  };
  const colorAt = map(pbr.baseColorTexture), packedAt = map(pbr.metallicRoughnessTexture);
  type Values = [red: number, green: number, blue: number, roughness: number];
  const samples: { area: number; values: Values }[] = [];
  for (const mesh of json.meshes) for (const primitive of mesh.primitives) {
    if (primitive.indices === undefined) throw new Error('The baked mesh has no indices');
    const positions = attribute(glb, primitive.attributes, 'POSITION').map(vec3), uvs = attribute(glb, primitive.attributes, 'TEXCOORD_0');
    const indices = scalars(glb, primitive.indices);
    for (let i = 0; i < indices.length; i += 3) {
      const corners = [at(indices, i, 'index'), at(indices, i + 1, 'index'), at(indices, i + 2, 'index')] as const;
      const [a, b, c] = [at(positions, corners[0], 'position'), at(positions, corners[1], 'position'), at(positions, corners[2], 'position')];
      const centroid = (axis: number) => corners.reduce((sum, index) => sum + at(at(uvs, index, 'UV'), axis, 'component') / 3, 0);
      const u = centroid(0), v = centroid(1);
      samples.push({ area: Math.hypot(...cross(sub(b, a), sub(c, a))) / 2,
        values: [linear(colorAt(u, v, 0)), linear(colorAt(u, v, 1)), linear(colorAt(u, v, 2)), packedAt(u, v, 1) / 255] });
    }
  }
  const total = samples.reduce((sum, sample) => sum + sample.area, 0);
  const average = (of: (values: Values) => number) => samples.reduce((sum, sample) => sum + sample.area * of(sample.values), 0) / total;
  const measure = (channel: 0 | 1 | 2 | 3) => {
    const mean = average(values => values[channel]);
    return { mean, spread: Math.sqrt(average(values => (values[channel] - mean) ** 2)) };
  };
  const red = measure(0), green = measure(1), blue = measure(2), roughness = measure(3);
  const color: Vec3 = [red.mean, green.mean, blue.mean], colorSpread: Vec3 = [red.spread, green.spread, blue.spread];
  return { color, roughness: roughness.mean, spread: { color: colorSpread, roughness: roughness.spread } };
}

export const distanceToMesh = (p: Vec3, triangles: readonly Triangle[]) => triangles.reduce((min, triangle) => Math.min(min, pointTriangleDistance(p, triangle)), Infinity);
