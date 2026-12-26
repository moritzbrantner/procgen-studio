import * as THREE from 'three';
import { texelDensity } from './stock-metrics.mjs';

// Keep the original buffers for shaded mode. Split vertices only on the overlay
// so a large triangle cannot lend its density to a tiny neighbour.
export function densityLayer(root) {
  const layer = new THREE.Group();
  const material = new THREE.MeshBasicMaterial({ vertexColors:true, side:THREE.DoubleSide, toneMapped:false });
  const samples = [];
  const sources = new Map();
  function syncPositions(changed) {
    for (const source of changed) {
      const {geometry, matrix} = sources.get(source);
      const target = geometry.attributes.position;
      const point = new THREE.Vector3();
      for (let i=0;i<target.count;i++) {
        point.fromBufferAttribute(source.attributes.position,source.index?.getX(i) ?? i).applyMatrix4(matrix);
        target.setXYZ(i,point.x,point.y,point.z);
      }
      target.needsUpdate = true;
      geometry.computeBoundingSphere();
    }
  }
  let collapsed = 0;
  root.updateMatrixWorld(true);
  root.traverse(node => {
    if (!node.isMesh) return;
    const geometry = node.geometry.index ? node.geometry.toNonIndexed() : node.geometry.clone();
    geometry.applyMatrix4(node.matrixWorld);
    sources.set(node.geometry,{geometry,matrix:node.matrixWorld.clone()});
    const {position,uv} = geometry.attributes;
    const {width,height} = node.material.map.image;
    const colours = new Float32Array(position.count*3);
    const point = i => [position.getX(i),position.getY(i),position.getZ(i)];
    const texel = i => [uv.getX(i),uv.getY(i)];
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
