// A small, independent GLB reader for the Geometry tests: world-space triangles of every mesh primitive (float
// positions, any index type, node TRS or matrix hierarchy). It shares no code with the producer or the viewer, so a
// test can measure output geometry without asking either to certify itself. bakedSurface reads baked maps the same way.
import { PNG } from 'pngjs';

const components = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const sizes = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

export function parseGlb(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error('Not a GLB');
  let offset = 12, json, bin;
  while (offset < bytes.byteLength) {
    const length = view.getUint32(offset, true), type = view.getUint32(offset + 4, true);
    const chunk = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(chunk));
    if (type === 0x004e4942) bin = chunk;
    offset += 8 + length;
  }
  return { json, bin };
}

export function accessor({ json, bin }, index) {
  const item = json.accessors[index];
  const viewInfo = json.bufferViews[item.bufferView];
  const Type = components[item.componentType];
  const size = sizes[item.type];
  const stride = viewInfo.byteStride ?? size * Type.BYTES_PER_ELEMENT;
  const start = bin.byteOffset + (viewInfo.byteOffset ?? 0) + (item.byteOffset ?? 0);
  const values = [];
  for (let i = 0; i < item.count; i += 1) {
    const element = new Type(bin.buffer.slice(start + i * stride, start + i * stride + size * Type.BYTES_PER_ELEMENT));
    values.push(size === 1 ? element[0] : [...element]);
  }
  return values;
}

const identity = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function multiply(a, b) {
  const out = new Array(16).fill(0);
  for (let c = 0; c < 4; c += 1) for (let r = 0; r < 4; r += 1) for (let k = 0; k < 4; k += 1) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return out;
}
function local(node) {
  if (node.matrix) return node.matrix;
  const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = node.scale ?? [1, 1, 1];
  const [tx, ty, tz] = node.translation ?? [0, 0, 0];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}
const apply = (m, [x, y, z]) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];

/** Every triangle of every mesh in the default scene, in world space: `[[a, b, c], …]` with `[x, y, z]` corners. */
export function glbTriangles(bytes) {
  return meshTriangles(parseGlb(bytes));
}

export function meshTriangles(glb) {
  const { json } = glb;
  const triangles = [];
  const visit = (index, parent) => {
    const node = json.nodes[index];
    const world = multiply(parent, local(node));
    if (node.mesh !== undefined && !node.extensions?.EXT_mesh_gpu_instancing) {
      for (const primitive of json.meshes[node.mesh].primitives) {
        if ((primitive.mode ?? 4) !== 4) throw new Error('Only triangle primitives are read');
        const positions = accessor(glb, primitive.attributes.POSITION).map(p => apply(world, p));
        const indices = primitive.indices === undefined ? positions.map((_, i) => i) : accessor(glb, primitive.indices);
        for (let i = 0; i < indices.length; i += 3) triangles.push([positions[indices[i]], positions[indices[i + 1]], positions[indices[i + 2]]]);
      }
    }
    for (const child of node.children ?? []) visit(child, world);
  };
  const scene = json.scenes?.[json.scene ?? 0];
  for (const root of scene?.nodes ?? []) visit(root, identity());
  return triangles;
}

/**
 * Every EXT_mesh_gpu_instancing instance of the default scene, in world space: `{ mesh, translation, scale }` per
 * instance. Only translation and scale are composed with the node's world transform; the tests read instances that
 * are not rotated, and a rotation (other than identity) is refused rather than misread. With `turned`, each instance
 * also carries its `rotation` as the file stores it (a quaternion `[x, y, z, w]`), for instances that follow a
 * surface's normal; the instancing node must then have no transform of its own.
 */
export function glbInstances(bytes, { turned = false } = {}) {
  const glb = parseGlb(bytes);
  const { json } = glb;
  const instances = [];
  const visit = (index, parent) => {
    const node = json.nodes[index];
    const world = multiply(parent, local(node));
    const attributes = node.extensions?.EXT_mesh_gpu_instancing?.attributes;
    if (attributes) {
      const translations = accessor(glb, attributes.TRANSLATION);
      const scales = attributes.SCALE === undefined ? translations.map(() => [1, 1, 1]) : accessor(glb, attributes.SCALE);
      const rotations = attributes.ROTATION === undefined ? [] : accessor(glb, attributes.ROTATION);
      if (!turned && rotations.some(([x, y, z, w]) => Math.abs(x) + Math.abs(y) + Math.abs(z) > 1e-6 || Math.abs(Math.abs(w) - 1) > 1e-6)) {
        throw new Error('Rotated instances are not read');
      }
      if (turned && world.some((value, i) => Math.abs(value - identity()[i]) > 1e-9)) {
        throw new Error('Turned instances under a transformed node are not read');
      }
      translations.forEach((translation, i) => instances.push({ mesh: node.mesh, translation: apply(world, translation), scale: scales[i],
        ...(turned ? { rotation: rotations[i] ?? [0, 0, 0, 1] } : {}) }));
    }
    for (const child of node.children ?? []) visit(child, world);
  };
  const scene = json.scenes?.[json.scene ?? 0];
  for (const root of scene?.nodes ?? []) visit(root, identity());
  return instances;
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** The enclosed volume of a closed triangle mesh (divergence theorem). */
export const meshVolume = triangles => Math.abs(triangles.reduce((sum, [a, b, c]) => sum + dot(a, cross(b, c)) / 6, 0));

export function bounds(points) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of points) for (let i = 0; i < 3; i += 1) { min[i] = Math.min(min[i], p[i]); max[i] = Math.max(max[i], p[i]); }
  return { min, max };
}

/** The distance from `p` to the closest point of triangle `abc` (Ericson, Real-Time Collision Detection 5.1.5). */
export function pointTriangleDistance(p, [a, b, c]) {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  const at = q => Math.hypot(...sub(p, q));
  const lerp = (x, y, t) => [x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t];
  if (d1 <= 0 && d2 <= 0) return at(a);
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return at(b);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return at(lerp(a, b, d1 / (d1 - d3)));
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return at(c);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return at(lerp(a, c, d2 / (d2 - d6)));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return at(lerp(b, c, (d4 - d3) / ((d4 - d3) + (d5 - d6))));
  const denominator = 1 / (va + vb + vc);
  const v = vb * denominator, w = vc * denominator;
  return at([a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w]);
}

const linear = value => (value /= 255) <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;

/**
 * What the baked maps of a one-material mesh show, read where the surface is: the base colour (linear) and roughness
 * texels under every triangle's centroid, weighted by the triangle's area. `spread` is the standard deviation, 0 for a
 * map with one value everywhere.
 */
export function bakedSurface(bytes) {
  const glb = parseGlb(bytes), { json, bin } = glb;
  if (json.materials?.length !== 1) throw new Error('Expected one baked material');
  const { pbrMetallicRoughness: pbr } = json.materials[0];
  if ([...(pbr.baseColorFactor ?? []), pbr.roughnessFactor ?? 1].some(factor => factor !== 1)) throw new Error('A baked material keeps its values in its maps');
  const map = slot => {
    if (!slot) throw new Error('The material has no baked maps');
    const { byteOffset = 0, byteLength } = json.bufferViews[json.images[json.textures[slot.index].source].bufferView];
    const png = PNG.sync.read(Buffer.from(bin.subarray(byteOffset, byteOffset + byteLength)));
    const texel = (at, size) => Math.min(size - 1, Math.max(0, Math.floor(at * size)));
    return ([u, v]) => png.data.subarray(4 * (texel(v, png.height) * png.width + texel(u, png.width)));
  };
  const colorAt = map(pbr.baseColorTexture), packedAt = map(pbr.metallicRoughnessTexture);
  const samples = [];
  for (const mesh of json.meshes) for (const primitive of mesh.primitives) {
    const positions = accessor(glb, primitive.attributes.POSITION), uvs = accessor(glb, primitive.attributes.TEXCOORD_0);
    const indices = accessor(glb, primitive.indices);
    for (let i = 0; i < indices.length; i += 3) {
      const corners = indices.slice(i, i + 3), [a, b, c] = corners.map(index => positions[index]);
      const uv = [0, 1].map(axis => corners.reduce((sum, index) => sum + uvs[index][axis] / 3, 0));
      const color = colorAt(uv);
      samples.push({ area: Math.hypot(...cross(sub(b, a), sub(c, a))) / 2, values: [linear(color[0]), linear(color[1]), linear(color[2]), packedAt(uv)[1] / 255] });
    }
  }
  const total = samples.reduce((sum, sample) => sum + sample.area, 0);
  const average = of => samples.reduce((sum, sample) => sum + sample.area * of(sample.values), 0) / total;
  const mean = [0, 1, 2, 3].map(channel => average(values => values[channel]));
  const spread = mean.map((middle, channel) => Math.sqrt(average(values => (values[channel] - middle) ** 2)));
  return { color: mean.slice(0, 3), roughness: mean[3], spread: { color: spread.slice(0, 3), roughness: spread[3] } };
}

export const distanceToMesh = (p, triangles) => triangles.reduce((min, triangle) => Math.min(min, pointTriangleDistance(p, triangle)), Infinity);
