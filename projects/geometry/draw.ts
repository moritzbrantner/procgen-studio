// What the geometry viewers draw, shared by a run's inspector (viewer-browser.ts) and the editor's preview
// (preview-browser.ts): a stage with a one-metre grid, and one node's outputs on it. Meshes and instances come from the
// GLB and are shaded; point clouds are dots and curves are lines, both from the sidecar; a material is shown on a ball.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createModelStage } from '../../src/model-viewer/stage.ts';
import type { Sidecar } from './contract.ts';
import { cloudPoints, curvePolylines, type Point } from './sidecar.ts';

const direction = new THREE.Vector3(0.2, 0.45, 1).normalize();
const curveColour = 0x1f5fbf, pointColour = 0xc2410c;

/** Whether an object draws geometry with a material, whatever kind it is. */
const isDrawn = (object: THREE.Object3D): object is THREE.Mesh | THREE.Line | THREE.Points =>
  object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points;

export function dispose(root: THREE.Object3D) {
  root.traverse(object => {
    if (!isDrawn(object)) return;
    object.geometry.dispose();
    for (const material of [object.material].flat()) {
      for (const value of Object.values(material)) if (value instanceof THREE.Texture) value.dispose();
      material.dispose();
    }
  });
}

function vectors(points: readonly Point[]) {
  return new THREE.BufferGeometry().setFromPoints(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
}

/** The point cloud and the curves of one sidecar as three.js objects: points as dots, each curve as a line. */
export function sidecarObjects(sidecar: Pick<Sidecar, 'pointCloud' | 'curves'>): THREE.Group {
  const group = new THREE.Group();
  const points = cloudPoints(sidecar);
  if (points.length) {
    const cloud = new THREE.Points(vectors(points), new THREE.PointsMaterial({ color: pointColour, size: 0.05, sizeAttenuation: true, toneMapped: false }));
    cloud.name = 'point cloud';
    group.add(cloud);
  }
  for (const curve of curvePolylines(sidecar)) {
    const line = curve.cyclic ? new THREE.LineLoop(vectors(curve.points)) : new THREE.Line(vectors(curve.points));
    line.material = curve.evaluated ? new THREE.LineBasicMaterial({ color: curveColour, toneMapped: false })
      : new THREE.LineDashedMaterial({ color: curveColour, dashSize: 0.08, gapSize: 0.05, toneMapped: false });
    if (!curve.evaluated) line.computeLineDistances();
    line.name = `${curve.type.toLowerCase()} curve`;
    group.add(line);
    const markers = new THREE.Points(vectors(curve.points), new THREE.PointsMaterial({ color: curveColour, size: 0.035, sizeAttenuation: true, toneMapped: false }));
    markers.name = 'curve points';
    group.add(markers);
  }
  return group;
}

/**
 * One node's outputs as a three.js group. Each output is `{ glb, sidecar, material }`: the GLB's bytes (an ArrayBuffer),
 * the parsed sidecar or null, and whether it is a material output.
 */
export type DrawnOutput = { glb: ArrayBuffer; sidecar: Sidecar | null; material: boolean };
export async function outputObjects(outputs: readonly DrawnOutput[]): Promise<THREE.Group> {
  const root = new THREE.Group();
  try {
    for (const output of outputs) {
      const gltf = await new GLTFLoader().parseAsync(output.glb, '');
      if (output.material) {
        // A material output has no mesh, so its plain look is shown on a ball.
        const ball = new THREE.Mesh(new THREE.SphereGeometry(0.5, 64, 32), await gltf.parser.getDependency('material', 0));
        ball.position.y = 0.5;
        ball.castShadow = ball.receiveShadow = true;
        root.add(ball);
        continue;
      }
      gltf.scene.traverse(object => {
        if (!(object instanceof THREE.Mesh)) return;
        object.castShadow = true; object.receiveShadow = true;
        // glTF has no field for an object-space normal map; Asset Tooling's bakes mark the material.
        for (const material of [object.material].flat()) if (material instanceof THREE.MeshStandardMaterial && material.userData.normalMapSpace === 'object') material.normalMapType = THREE.ObjectSpaceNormalMap;
      });
      root.add(gltf.scene);
      if (output.sidecar) root.add(sidecarObjects(output.sidecar));
    }
  } catch (error) {
    dispose(root);
    throw error;
  }
  return root;
}

/** The stage a geometry viewer draws on. `show` replaces what is on it; `fit` frames it from the camera's direction. */
export function createGeometryStage(viewport: HTMLElement, label: string) {
  const stage = createModelStage(viewport, label);
  const { scene, camera, controls, sun, render } = stage;
  const grid = new THREE.GridHelper(20, 20, 0x7d8e82, 0xb5c4ba);
  grid.position.y = -0.002;
  scene.add(grid);
  sun.position.set(-5, 10, 7);
  Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 10, bottom: -10, near: 0.1, far: 40 });
  camera.near = 0.01; camera.far = 500;
  controls.target.set(0, 0.5, 0);
  camera.position.copy(controls.target).addScaledVector(direction, 6);
  controls.update();
  stage.resize();
  let content: THREE.Object3D | undefined, bounds: THREE.Box3 | undefined;

  function fit() {
    if (!bounds || bounds.isEmpty()) return;
    const center = bounds.getCenter(new THREE.Vector3());
    const radius = Math.max(bounds.getSize(new THREE.Vector3()).length() / 2, 0.25);
    const halfAngle = Math.min(THREE.MathUtils.degToRad(camera.fov / 2), Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect));
    const offset = camera.position.clone().sub(controls.target);
    if (!offset.length()) offset.copy(direction);
    controls.target.copy(center);
    camera.position.copy(center).add(offset.normalize().multiplyScalar(radius / Math.sin(halfAngle) * 1.1));
    controls.update();
    render();
  }

  function clear() {
    if (content) { scene.remove(content); dispose(content); content = undefined; }
    render();
  }

  /** Put `root` on the stage in place of what is there. With `keepCamera` the camera stays where the person left it. */
  function show(root: THREE.Object3D, { keepCamera = false } = {}) {
    if (content) { scene.remove(content); dispose(content); }
    content = root;
    scene.add(root);
    bounds = new THREE.Box3().setFromObject(root);
    if (keepCamera) render(); else fit();
    return { empty: bounds.isEmpty() };
  }

  return { stage, show, clear, fit };
}
