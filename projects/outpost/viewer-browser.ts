import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createModelStage, embedded, find, type ModelStage } from '../../src/model-viewer/stage.ts';
import { messageOf } from '../../src/project.ts';
import type { ViewerPlan } from './viewer.ts';

const viewport = find('#viewport'), status = find('#status'), modelButton = find('#model-tab'), planButton = find('#plan-tab'), plan = find('#plan');
let stage: ModelStage | undefined;

function render() {
  stage?.render();
}

function showPlan(show: boolean) {
  viewport.hidden = show;
  plan.hidden = !show;
  modelButton.setAttribute('aria-pressed', String(!show));
  planButton.setAttribute('aria-pressed', String(show));
  if (!show) resize();
}
modelButton.addEventListener('click', () => showPlan(false));
planButton.addEventListener('click', () => showPlan(true));

function resize() {
  stage?.resize();
}

try {
  const bytes = Uint8Array.from(atob((find('#model-data').textContent ?? '').trim()), c => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: 'model/gltf-binary' }));
  find<HTMLAnchorElement>('#download').href = url;
  stage = createModelStage(viewport, '3D house model. Drag to orbit, scroll to zoom, or use arrow keys to rotate.');
  const { scene, camera, controls, sun } = stage;
  const gltf = await new GLTFLoader().loadAsync(url);
  scene.add(gltf.scene);
  const planData = embedded<ViewerPlan>('#viewer-plan');
  const roofItems = new Map((planData.items ?? []).map((item, index): [number, string | undefined] => [index, item.key?.replace('outpost.kit.', '')]).filter(([, key]) => key === 'roof' || key === 'roof-verge'));
  gltf.scene.traverse(object => {
    if (object instanceof THREE.Mesh) { object.castShadow = true; object.receiveShadow = true; }
  });
  const nodes: { name?: string; children?: number[] }[] = gltf.parser.json.nodes;
  const roofNodeIndices = nodes.flatMap((node, index) => {
    const match = /^(\d+)\.(roof|roof-verge)$/.exec(node.name || '');
    return match && roofItems.get(Number(match[1])) === match[2] && node.children?.length ? [index] : [];
  });
  const roofBranches = await Promise.all(roofNodeIndices.map((index): Promise<THREE.Object3D> => gltf.parser.getDependency('node', index)));
  if (roofBranches.length) {
    const roofButton = find('#roof');
    roofButton.hidden = false;
    roofButton.addEventListener('click', () => {
      const hide = roofButton.getAttribute('aria-pressed') !== 'true';
      for (const branch of roofBranches) branch.visible = !hide;
      roofButton.setAttribute('aria-pressed', String(hide));
      roofButton.textContent = hide ? 'Show roof' : 'Hide roof';
      render();
    });
  }
  const bounds = new THREE.Box3().setFromObject(gltf.scene);
  if (bounds.isEmpty()) throw new Error('The model has no visible geometry.');
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  const radius = Math.max(size.length() / 2, 0.1);
  controls.target.copy(center);
  const side = planData.porch?.side === 'right' ? 1 : -1;
  const direction = new THREE.Vector3(side * 0.65, 0.8, 1).normalize();
  const right = new THREE.Vector3(0, 1, 0).cross(direction).normalize();
  const up = direction.clone().cross(right).normalize();
  function fit() {
    const aspect = viewport.clientWidth / Math.max(viewport.clientHeight, 1);
    const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const tanH = tanV * aspect;
    let distance = 0;
    for (const x of [bounds.min.x, bounds.max.x]) for (const y of [bounds.min.y, bounds.max.y]) for (const z of [bounds.min.z, bounds.max.z]) {
      const offset = new THREE.Vector3(x, y, z).sub(center);
      distance = Math.max(distance, offset.dot(direction) + Math.abs(offset.dot(right)) / tanH, offset.dot(direction) + Math.abs(offset.dot(up)) / tanV);
    }
    controls.target.copy(center);
    camera.position.copy(center).addScaledVector(direction, distance * 1.12);
    controls.update();
    render();
  }
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(radius * 15, radius * 15), new THREE.ShadowMaterial({ opacity: 0.2 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = bounds.min.y - radius * 0.002;
  ground.receiveShadow = true;
  scene.add(ground);
  sun.position.copy(center).add(new THREE.Vector3(-radius * 1.5, radius * 3, radius * 2));
  sun.target.position.copy(center);
  scene.add(sun.target);
  Object.assign(sun.shadow.camera, { left: -radius * 2, right: radius * 2, top: radius * 2, bottom: -radius * 2, near: radius * 0.1, far: radius * 10 });
  sun.shadow.camera.updateProjectionMatrix();
  camera.near = Math.max(radius / 1000, 0.001);
  camera.far = radius * 100;
  controls.minDistance = radius * 0.15;
  controls.maxDistance = radius * 20;
  camera.updateProjectionMatrix();
  find('#reset').addEventListener('click', () => {
    if (viewport.hidden) showPlan(false);
    fit();
  });
  resize();
  fit();
  status.textContent = '';
} catch (error) {
  status.textContent = `Unable to display the model: ${messageOf(error)}. You can still open the plan or download the GLB.`;
}
