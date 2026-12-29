// Writes the starter geometry the Geometry project feeds into the library groups. Run it from the Studio checkout:
//
//   bun projects/geometry/fixtures/generate.ts
//
// The library has no group that makes a cutter block, so it comes in as geometry; the arch curve predates the Spiral
// group and stays for graphs saved with it (fixtures/untyped.workflow.json). These files use
// the producer's own interchange: a GLB plus, for the curve, a geometry-nodes-sidecar-v1 sidecar written with the
// producer's serializeGeometrySidecar (the same way its Blender tests feed curves in). Both are in glTF's frame
// (+Y up, metres). The output is byte-stable, so a rerun reproduces the committed files.
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { pinnedCheckout } from '../../../src/producers.ts';

const { values } = parseArgs({ options: { 'asset-tooling': { type: 'string' } } });
const assets = resolve(values['asset-tooling'] ?? pinnedCheckout('asset-tooling'));
const require = createRequire(join(assets, 'package.json'));
const { Document, NodeIO } = await import(pathToFileURL(require.resolve('@gltf-transform/core')).href);
const { serializeGeometrySidecar } = await import(pathToFileURL(join(assets, 'src/geometry-nodes.ts')).href);
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const here = import.meta.dir;

/** A semicircular arch of radius 1.5 m in the XY plane, rising in +Y: seven Catmull-Rom control points. */
export const arch = { radius: 1.5, points: 7, resolution: 12 };
const archPoints = Array.from({ length: arch.points }, (_, i) => {
  const angle = Math.PI * (1 - i / (arch.points - 1));
  return [arch.radius * Math.cos(angle), arch.radius * Math.sin(angle), 0].map(v => Math.fround(Number(v.toFixed(6))) + 0);
});

/** A block over the arch's upper right: x 0.2..2.5, y 0.9..2.5, z −1..1, with its own material for the cut faces. */
export const cutter: { min: Vec3; max: Vec3 } = { min: [0.2, 0.9, -1], max: [2.5, 2.5, 1] };

async function emptyGlb() {
  const document = new Document();
  document.createScene('empty');
  return new NodeIO().writeBinary(document);
}

type Vec3 = [x: number, y: number, z: number];
async function block({ min, max }: { min: Vec3; max: Vec3 }) {
  const document = new Document(), buffer = document.createBuffer();
  const positions: number[] = [], normals: number[] = [], indices: number[] = [];
  for (const [axis, u, v] of [[0, 1, 2], [1, 2, 0], [2, 0, 1]] as const) for (const side of [-1, 1]) {
    const base = positions.length / 3;
    const quad = side > 0 ? [[0, 0], [1, 0], [1, 1], [0, 1]] as const : [[0, 0], [0, 1], [1, 1], [1, 0]] as const;
    for (const [a, b] of quad) {
      const p: Vec3 = [0, 0, 0], n: Vec3 = [0, 0, 0];
      p[axis] = side > 0 ? max[axis] : min[axis];
      p[u] = a ? max[u] : min[u];
      p[v] = b ? max[v] : min[v];
      n[axis] = side;
      positions.push(...p);
      normals.push(...n);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const accessor = (array: Float32Array) => document.createAccessor().setType('VEC3').setArray(array).setBuffer(buffer);
  const primitive = document.createPrimitive()
    .setAttribute('POSITION', accessor(new Float32Array(positions))).setAttribute('NORMAL', accessor(new Float32Array(normals)))
    .setIndices(document.createAccessor().setType('SCALAR').setArray(new Uint16Array(indices)).setBuffer(buffer))
    .setMaterial(document.createMaterial('cut').setBaseColorFactor([0.86, 0.42, 0.16, 1]).setRoughnessFactor(0.8).setMetallicFactor(0));
  document.createScene('cutter').addChild(document.createNode('cutter-block').setMesh(document.createMesh('cutter-block').addPrimitive(primitive)));
  return new NodeIO().writeBinary(document);
}

const curveGlb = await emptyGlb();
const sidecar = serializeGeometrySidecar({
  schema: 'geometry-nodes-sidecar-v1', socket: 'Curve', frame: 'gltf', glb: { sha256: sha256(curveGlb), byteLength: curveGlb.length },
  mesh: null, instances: null, pointCloud: null,
  curves: {
    count: 1, pointCount: archPoints.length, offsets: [0, archPoints.length], types: ['CATMULL_ROM'], cyclic: [false],
    resolution: [arch.resolution], positions: archPoints.flat(), pointAttributes: [], curveAttributes: [],
  },
});
await writeFile(join(here, 'arch-curve.glb'), curveGlb);
await writeFile(join(here, 'arch-curve.geometry.json'), sidecar);
await writeFile(join(here, 'cutter-block.glb'), await block(cutter));
console.log('Wrote arch-curve.glb, arch-curve.geometry.json and cutter-block.glb in ' + here);
