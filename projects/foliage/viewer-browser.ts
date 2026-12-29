import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { createModelStage, embedded, find as $, parsedGltf } from '../../src/model-viewer/stage.ts';
import { messageOf } from '../../src/project.ts';
import type { CollisionMesh, KitAsset, Resources } from './kit.ts';
import type { ViewerAsset } from './viewer.ts';

const { assets, resources } = embedded<{ assets: ViewerAsset[]; resources: Resources }>('#data');
const angleMenu = $<HTMLSelectElement>('#angle'), baselineButton = $<HTMLButtonElement>('#baseline');
const isMesh = (object: T.Object3D): object is T.Mesh => object instanceof T.Mesh;
const materialsOf = (mesh: T.Mesh): T.Material[] => [mesh.material].flat();
const { renderer, scene, camera, controls, sun, render } = createModelStage($('#viewport'), 'Selected asset. Orbit with arrow keys or drag.');
sun.position.set(6, 9, 6);
const manager = new T.LoadingManager();
manager.setURLModifier(url => {
  const content = Object.hasOwn(resources, url) ? resources[url] : undefined;
  if (content === undefined) throw new Error('Missing local resource ' + url.slice(0, 80));
  return content;
});
const textures = new KTX2Loader(manager).setTranscoderPath('basis/').detectSupport(renderer);
const loader = new GLTFLoader(manager).setKTX2Loader(textures);
// Only expose isolation for paired bark and leaf materials. Distant shells
// may carry the bark material on the entire model.
function hasBranches(model: T.Object3D) {
  const materials = new Set<string>();
  model.traverse(o => {
    if (isMesh(o)) for (const m of materialsOf(o)) materials.add(m.name);
  });
  return [...materials].some(name => name.endsWith('_Leaves') && materials.has(name.replace(/_Leaves$/, '_Bark')));
}

const modes = ['branches', 'model', 'wire', 'collisionMode'] as const;
let current: KitAsset | undefined, models: T.Object3D[] = [], proxy: T.Mesh | undefined, level = 0, mode: (typeof modes)[number] = 'model', serial = 0;
const pressed = (element: Element, value: boolean) => element.setAttribute('aria-pressed', String(value));

function collision(mesh: CollisionMesh) {
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(mesh.vertices.flat(), 3));
  geometry.setIndex(mesh.triangles.flat());
  const solid = new T.Mesh(geometry, new T.MeshBasicMaterial({ color: 0xff932d, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
  solid.add(new T.LineSegments(new T.EdgesGeometry(geometry, 0.1), new T.LineBasicMaterial({ color: 0x7e370b })));
  return solid;
}

function frame() {
  const subject = mode === 'collisionMode' && proxy ? proxy : models[0];
  if (!subject) return;
  const box = new T.Box3().setFromObject(subject, true);
  const size = box.getSize(new T.Vector3());
  const target = box.getCenter(new T.Vector3());
  const low = size.y < size.z * 0.4;
  const angle = angleMenu.value;
  const direction = new T.Vector3(0.25, low ? 1.65 : 0.23, 1);
  if (angle === 'side') direction.set(1, direction.y, -0.25);
  if (angle === 'under') direction.y = -0.73;
  if (angle === 'detail' && !low) target.y += 0.16 * size.y;
  direction.normalize();
  controls.target.copy(target);
  camera.position.copy(target).add(direction);
  camera.lookAt(target);
  camera.updateMatrixWorld();
  const tan = Math.tan(T.MathUtils.degToRad(camera.fov / 2));
  let distance = 0;
  const corner = new T.Vector3(), transform = new T.Matrix4();
  subject.traverse(object => {
    if (!isMesh(object)) return;
    transform.multiplyMatrices(camera.matrixWorldInverse, object.matrixWorld);
    const points = object.geometry.getAttribute('position');
    for (let i = 0; i < points.count; i++) {
      corner.fromBufferAttribute(points, i).applyMatrix4(transform);
      distance = Math.max(distance, 1 + corner.z + Math.max(Math.abs(corner.x) / camera.aspect, Math.abs(corner.y)) / tan);
    }
  });
  camera.position.copy(target).addScaledVector(direction, distance * (angle === 'detail' ? 0.54 : 1.10));
  controls.update();
  $('#size').textContent = (subject === proxy ? 'Collider ' : 'Model ') + size.toArray().map(n => n.toFixed(2)).join(' × ') + ' m · W × H × D';
}

function draw() {
  if (!current) return;
  $('#branches').hidden = !models[level]?.userData.hasBranches;
  if (mode === 'branches' && $('#branches').hidden) mode = 'model';
  for (const id of modes) pressed($('#' + id), mode === id);
  for (const [i, model] of models.entries()) {
    model.visible = i === level;
    model.traverse(o => {
      if (!isMesh(o)) return;
      for (const m of materialsOf(o)) {
        m.visible = mode !== 'branches' || m.name.endsWith('_Bark');
        if (m instanceof T.MeshBasicMaterial || m instanceof T.MeshStandardMaterial) m.wireframe = mode === 'wire';
        const ghost = mode === 'collisionMode' && Boolean(proxy);
        if (m.transparent !== ghost) {
          m.transparent = ghost;
          m.opacity = ghost ? 0.08 : 1;
          m.depthWrite = !ghost;
          m.needsUpdate = true;
        }
      }
    });
  }
  if (proxy) proxy.visible = mode === 'collisionMode';
  [...$('#levels').children].forEach((button, i) => pressed(button, i === level));
  $('#status').textContent = mode === 'collisionMode' && !proxy ? (current.collision === 'none' ? 'Walk-through foliage · No collision mesh' : 'No collision declaration in this export') : '';
  render();
}

function dispose(object: T.Object3D) {
  scene.remove(object);
  object.traverse(o => {
    if (!(o instanceof T.Mesh || o instanceof T.LineSegments)) return;
    o.geometry.dispose();
    for (const m of [o.material].flat()) {
      for (const item of Object.values(m)) if (item instanceof T.Texture) item.dispose();
      m.dispose();
    }
  });
}

async function select(compare = false) {
  const ticket = ++serial;
  const id = new URLSearchParams(location.hash.slice(1)).get('node');
  const candidate = assets.find(item => item.id === id) ?? assets[0];
  if (!candidate) throw new Error('This page has no assets.');
  const earlier = compare && current === candidate ? candidate.baseline : undefined;
  const previousBuild = earlier !== undefined;
  const asset: KitAsset = earlier ?? candidate;
  const saved = compare && { level, position: camera.position.clone(), rotation: camera.quaternion.clone(), target: controls.target.clone() };
  baselineButton.hidden = !candidate.baseline;
  baselineButton.disabled = true;
  pressed(baselineButton, previousBuild);
  delete document.body.dataset.ready;
  current = undefined;
  $('#status').textContent = 'Loading ' + asset.label + '…';
  $('#levels').replaceChildren();
  for (const object of models) dispose(object);
  if (proxy) dispose(proxy);
  models = []; proxy = undefined;
  render();
  for (const button of $('nav').querySelectorAll<HTMLElement>(':scope > *')) pressed(button, button.dataset.node === candidate.id);
  const loaded = await Promise.all(asset.levels.map(async item => {
    const input = typeof item.scene === 'string' ? Uint8Array.from(atob(item.scene), c => c.charCodeAt(0)).buffer : parsedGltf(item.scene);
    const { scene: model } = await loader.parseAsync(input, '');
    let triangles = 0;
    model.traverse(o => {
      if (!isMesh(o)) return;
      triangles += (o.geometry.index ?? o.geometry.getAttribute('position')).count / 3;
      if (o.material instanceof T.MeshStandardMaterial && o.material.userData.normalMapSpace === 'object') o.material.normalMapType = T.ObjectSpaceNormalMap;
    });
    if (triangles !== item.triangles) throw new Error('Unexpected mesh count at ' + item.variant);
    model.userData.hasBranches = hasBranches(model);
    return model;
  }));
  const [first] = loaded;
  if (serial !== ticket || !first) return loaded.forEach(dispose);
  models = loaded;
  current = asset;
  scene.add(...models);
  if (asset.collisionMesh) { proxy = collision(asset.collisionMesh); scene.add(proxy); }
  $('h1').textContent = candidate.label + (previousBuild ? ' · Previous build' : '');
  $('#key').textContent = asset.key + (asset.generator ? ' · ' + asset.generator : '') + (asset.attach ? ' · ' + asset.attach : '');
  const mesh = asset.collisionMesh;
  $('#collision').textContent = mesh
    ? [mesh.convex === true ? 'Convex hull' : 'Collision mesh', mesh.vertices.length + ' vertices', mesh.triangles.length + ' triangles'].join(' · ')
    : asset.collision === 'none' ? 'Collision · None (walk-through)' : 'Collision · Undeclared';
  const size = new T.Box3().setFromObject(first, true).getSize(new T.Vector3());
  const previewAspect = (size.x + size.z) / Math.max(size.y, 0.001);
  const previous = mode;
  mode = 'model';
  frame();
  for (const [i, item] of asset.levels.entries()) {
    level = i;
    draw();
    const button = document.createElement('button'), image = new Image();
    const canvas = renderer.domElement;
    // Trim side margins on upright subjects. Keep full width for spreading plants.
    const preview = document.createElement('canvas');
    const width = Math.min(canvas.width, Math.ceil(canvas.height * Math.max(2, previewAspect)));
    preview.width = 480; preview.height = Math.round(480 * canvas.height / width);
    preview.getContext('2d')?.drawImage(canvas, (canvas.width - width) / 2, 0, width, canvas.height, 0, 0, 480, preview.height);
    image.src = preview.toDataURL();
    image.alt = '';
    const title = document.createElement('strong'), detail = document.createElement('small');
    title.textContent = item.variant === 'impostor' ? 'Impostor · fallback' : 'LOD ' + i;
    detail.textContent = item.triangles.toLocaleString('en-US') + ' triangles' +
      (item.referenceMaxDistance ? ' · to ' + Math.round(item.referenceMaxDistance) + ' m' : ' · far');
    button.append(image, title, detail);
    button.onclick = () => {
      level = i;
      if (mode === 'collisionMode') { mode = 'model'; frame(); }
      draw();
    };
    $('#levels').append(button);
  }
  level = saved ? saved.level : 0;
  mode = previous;
  frame();
  if (saved) {
    camera.position.copy(saved.position);
    camera.quaternion.copy(saved.rotation);
    controls.target.copy(saved.target);
  }
  draw();
  baselineButton.disabled = false;
  document.body.dataset.ready = candidate.id;
}

for (const asset of assets) {
  const button = document.createElement('button');
  button.textContent = asset.label;
  button.dataset.node = asset.id;
  button.onclick = () => { location.hash = 'node=' + encodeURIComponent(asset.id); };
  $('nav').append(button);
}
for (const id of modes) $('#' + id).onclick = () => {
  const reframe = mode === 'collisionMode' || id === 'collisionMode';
  mode = id;
  if (current && reframe) frame();
  draw();
};
angleMenu.onchange = () => { if (current) { frame(); draw(); } };
$('#reset').onclick = () => {
  angleMenu.value = 'front';
  if (current) { frame(); draw(); }
};
const refresh = (compare = false) => select(compare).catch((error: unknown) => { $('#status').textContent = messageOf(error); console.error(error); });
baselineButton.onclick = () => refresh(true);
window.addEventListener('hashchange', () => refresh());
refresh();
