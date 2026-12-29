import * as THREE from 'three';
import { texelDensity } from './stock-metrics.ts';
import type { ChangedGeometry } from './workshop.ts';

// Keep the original buffers for shaded mode. Split vertices only on the overlay
// so a large triangle cannot lend its density to a tiny neighbour.
export function densityLayer(root: THREE.Object3D) {
  const layer = new THREE.Group();
  const material = new THREE.MeshBasicMaterial({ vertexColors:true, side:THREE.DoubleSide, toneMapped:false });
  const samples: number[] = [];
  const sources = new Map<THREE.BufferGeometry, { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4 }>();
  function syncPositions(changed: ChangedGeometry) {
    for (const source of changed) {
      const known = sources.get(source);
      if (!known) continue;
      const {geometry, matrix} = known;
      const target = geometry.getAttribute('position');
      const point = new THREE.Vector3();
      for (let i=0;i<target.count;i++) {
        point.fromBufferAttribute(source.getAttribute('position'),source.index?.getX(i) ?? i).applyMatrix4(matrix);
        target.setXYZ(i,point.x,point.y,point.z);
      }
      target.needsUpdate = true;
      geometry.computeBoundingSphere();
    }
  }
  let collapsed = 0;
  root.updateMatrixWorld(true);
  root.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return;
    const map = node.material instanceof THREE.MeshStandardMaterial ? node.material.map : undefined;
    const image = map?.image as {width:number;height:number} | undefined;
    if (!image) throw new Error('Missing colour map on ' + node.name);
    const geometry = node.geometry.index ? node.geometry.toNonIndexed() : node.geometry.clone();
    geometry.applyMatrix4(node.matrixWorld);
    sources.set(node.geometry,{geometry,matrix:node.matrixWorld.clone()});
    const position = geometry.getAttribute('position'), uv = geometry.getAttribute('uv');
    const {width,height} = image;
    const colours = new Float32Array(position.count*3);
    const point = (i: number) => [position.getX(i),position.getY(i),position.getZ(i)] as const;
    const texel = (i: number) => [uv.getX(i),uv.getY(i)] as const;
    for (let i=0;i<position.count;i+=3) {
      const px = texelDensity(point(i),point(i+1),point(i+2),texel(i),texel(i+1),texel(i+2),width,height);
      if (px) samples.push(px); else collapsed++;
      const color = new THREE.Color(!px ? 0xf3259b : px<64 ? 0x3166de : px<256 ? 0x36b88d : 0xf5a445);
      for (let j=i;j<i+3;j++) color.toArray(colours,j*3);
    }
    geometry.setAttribute('color',new THREE.BufferAttribute(colours,3));
    layer.add(new THREE.Mesh(geometry,material));
  });
  samples.sort((a,b) => a-b);
  layer.visible = false;
  return { layer, syncPositions, collapsed, median:Math.round(samples[Math.floor(samples.length/2)] ?? 0) };
}
