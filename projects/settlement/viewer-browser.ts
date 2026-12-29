import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createModelStage, embedded, find } from '../../src/model-viewer/stage.ts';
import { messageOf } from '../../src/project.ts';
import type { ViewerProp } from './viewer.ts';

const assets = embedded<ViewerProp[]>('#assets');
const viewport = find('#viewport'), list = find('#list'), status = find('#status'), title = find('#title'), downloads = find('#downloads');
const scale = find('#scale'), search = find<HTMLInputElement>('#search'), materials = find('#materials');
const stage = createModelStage(viewport, '3D prop. Drag to orbit, scroll to zoom, or use arrow keys to rotate.');
const { scene, camera, controls, sun, render, resize } = stage;
const grid = new THREE.GridHelper(20, 20, 0x7d8e82, 0xb5c4ba);
grid.position.y = -0.003;
scene.add(grid);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), new THREE.ShadowMaterial({ opacity: 0.22 }));
ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.002;
ground.receiveShadow = true;
scene.add(ground);
sun.position.set(-5, 10, 7);
Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 10, bottom: -10, near: 0.1, far: 40 });
sun.shadow.camera.updateProjectionMatrix();
camera.near = 0.01; camera.far = 200;
controls.minDistance = 0.1; controls.maxDistance = 100;
const direction = new THREE.Vector3(-0.7, 0.55, 1).normalize();
let selected: ViewerProp | undefined, model: THREE.Object3D | undefined, bounds: THREE.Box3 | undefined, sequence = 0;

function drawList() {
  list.replaceChildren();
  const term = search.value.toLowerCase();
  for (const asset of assets) {
    if (![asset.label, asset.assetId, asset.family, asset.status].some(value => String(value ?? '').toLowerCase().includes(term))) continue;
    const button = document.createElement('button');
    button.className = 'item'; button.type = 'button'; button.setAttribute('aria-pressed', String(asset === selected));
    const name = document.createElement('span'); name.textContent = asset.label || asset.assetId || asset.id;
    const detail = document.createElement('small'); detail.textContent = [asset.family, asset.status].filter(Boolean).join(' · ');
    button.append(name, detail); button.addEventListener('click', () => void select(asset)); list.append(button);
  }
}
function setDistance(distance: number) {
  if (!bounds) return;
  const center = bounds.getCenter(new THREE.Vector3());
  const offset = camera.position.clone().sub(controls.target);
  if (!offset.length()) offset.copy(direction);
  controls.target.copy(center);
  camera.position.copy(center).add(offset.normalize().multiplyScalar(distance));
  controls.update(); render();
}
function gameplay() { setDistance(8); }
function fit() {
  if (!bounds) return;
  const radius = Math.max(bounds.getSize(new THREE.Vector3()).length() / 2, 0.1);
  const halfAngle = Math.min(THREE.MathUtils.degToRad(camera.fov / 2), Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect));
  setDistance(radius / Math.sin(halfAngle) * 1.15);
}
find('#gameplay').addEventListener('click', gameplay);
find('#closeup').addEventListener('click', fit);
search.addEventListener('input', drawList);
function disposeModel(root: THREE.Object3D) {
  root.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    object.geometry.dispose();
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      for (const value of Object.values(material)) if (value instanceof THREE.Texture) value.dispose();
      material.dispose();
    }
  });
}
async function select(asset: ViewerProp) {
  selected = asset; const current = ++sequence;
  drawList(); title.textContent = asset.label || asset.assetId || asset.id;
  downloads.replaceChildren();
  for (const [key, label] of [['model','GLB'], ['archive','Bundle'], ['recipe','Recipe'], ['descriptor','Descriptor'], ['provenance','Provenance']] as const) {
    const href = asset.downloads?.[key];
    if (!href) continue;
    const link = document.createElement('a'); link.href = href; link.textContent = label; link.setAttribute('download', ''); downloads.append(link);
  }
  if (model) { scene.remove(model); disposeModel(model); model = undefined; }
  materials.replaceChildren();
  const empty = document.createElement('li'); empty.textContent = 'None loaded'; materials.append(empty);
  bounds = undefined;
  if (!asset.glb) { status.textContent = asset.evidence || `${asset.status}: no generated model in this run.`; scale.textContent = 'Grid spacing: 1 metre'; render(); return; }
  status.textContent = 'Loading model…'; scale.textContent = 'Grid spacing: 1 metre'; render();
  try {
    const bytes = Uint8Array.from(atob(asset.glb), c => c.charCodeAt(0));
    const gltf = await new GLTFLoader().parseAsync(bytes.buffer, '');
    if (current !== sequence) { disposeModel(gltf.scene); return; }
    model = gltf.scene; scene.add(model);
    const names = new Set<string>();
    model.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return;
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) names.add(material.name || 'Unnamed material');
    });
    materials.replaceChildren();
    for (const name of names) { const item = document.createElement('li'); item.textContent = name; materials.append(item); }
    if (!names.size) { const item = document.createElement('li'); item.textContent = 'None found'; materials.append(item); }
    model.traverse(object => { if (object instanceof THREE.Mesh) { object.castShadow = true; object.receiveShadow = true; } });
    bounds = new THREE.Box3().setFromObject(model);
    if (bounds.isEmpty()) throw new Error('The model has no visible geometry.');
    const size = bounds.getSize(new THREE.Vector3());
    scale.textContent = `Grid spacing: 1 metre · ${size.x.toFixed(2)} × ${size.y.toFixed(2)} × ${size.z.toFixed(2)} m (W × H × D)`;
    status.textContent = asset.evidence || '';
    // Preserve camera orientation and physical distance when changing models.
    const distance = camera.position.distanceTo(controls.target) || 8;
    setDistance(distance);
  } catch (error) { if (current === sequence) status.textContent = `Unable to display the model: ${messageOf(error)}`; }
}
controls.target.set(0, 0.5, 0); camera.position.copy(controls.target).addScaledVector(direction, 8); controls.update(); resize();
drawList();
const initial = assets.find(asset => asset.glb);
if (initial) void select(initial);
