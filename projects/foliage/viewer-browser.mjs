import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { createModelStage } from '../../src/model-viewer/stage.mjs';

const $ = selector => document.querySelector(selector);
const { assets, resources } = JSON.parse($('#data').textContent);
const { renderer, scene, camera, controls, sun, render } = createModelStage($('#viewport'), 'Selected asset. Orbit with arrow keys or drag.');
sun.position.set(6, 9, 6);
const manager = new T.LoadingManager();
manager.setURLModifier(url => {
  if (!Object.hasOwn(resources, url)) throw new Error('Missing local resource ' + url.slice(0, 80));
  return resources[url];
});
const textures = new KTX2Loader(manager).setTranscoderPath('basis/').detectSupport(renderer);
const loader = new GLTFLoader(manager).setKTX2Loader(textures);
// Only expose isolation for paired bark and leaf materials. Distant shells
// may carry the bark material on the entire model.
function hasBranches(model) {
  const materials = new Set();
  model.traverse(o => {
    if (o.isMesh) for (const m of [o.material].flat()) materials.add(m.name);
  });
  return [...materials].some(name => name.endsWith('_Leaves') && materials.has(name.replace(/_Leaves$/, '_Bark')));
}

const modes = ['branches', 'model', 'wire', 'collisionMode'];
let current, models = [], proxy, level = 0, mode = 'model', serial = 0;
const pressed = (element, value) => element.setAttribute('aria-pressed', String(value));

function collision(mesh) {
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(mesh.vertices.flat(), 3));
  geometry.setIndex(mesh.triangles.flat());
  const solid = new T.Mesh(geometry, new T.MeshBasicMaterial({ color: 0xff932d, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
  solid.add(new T.LineSegments(new T.EdgesGeometry(geometry, 0.1), new T.LineBasicMaterial({ color: 0x7e370b })));
  return solid;
}

function frame() {
  const subject = mode === 'collisionMode' && proxy ? proxy : models[0];
  const box = new T.Box3().setFromObject(subject, true);
  const size = box.getSize(new T.Vector3());
  const target = box.getCenter(new T.Vector3());
  const low = size.y < size.z * 0.4;
  const angle = $('#angle').value;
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
    if (!object.isMesh) return;
    transform.multiplyMatrices(camera.matrixWorldInverse, object.matrixWorld);
    const points = object.geometry.attributes.position;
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
  $('#branches').hidden = !models[level].userData.hasBranches;
  if (mode === 'branches' && $('#branches').hidden) mode = 'model';
  for (const id of modes) pressed($('#' + id), mode === id);
  for (const [i, model] of models.entries()) {
    model.visible = i === level;
    model.traverse(o => {
      if (!o.isMesh) return;
      for (const m of [o.material].flat()) {
        m.visible = mode !== 'branches' || m.name.endsWith('_Bark');
        m.wireframe = mode === 'wire';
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

function dispose(object) {
  scene.remove(object);
  object.traverse(o => {
    o.geometry?.dispose();
    for (const m of [o.material].flat().filter(Boolean)) {
      for (const item of Object.values(m)) if (item?.isTexture) item.dispose();
      m.dispose();
    }
  });
}

async function select(compare = false) {
  const ticket = ++serial;
  const id = new URLSearchParams(location.hash.slice(1)).get('node');
  const candidate = assets.find(item => item.id === id) ?? assets[0];
  const previousBuild = Boolean(compare && current === candidate);
  const asset = previousBuild ? candidate.baseline : candidate;
  const saved = compare && { level, position: camera.position.clone(), rotation: camera.quaternion.clone(), target: controls.target.clone() };
  $('#baseline').hidden = !candidate.baseline;
  $('#baseline').disabled = true;
  pressed($('#baseline'), previousBuild);
  delete document.body.dataset.ready;
  current = null;
  $('#status').textContent = 'Loading ' + asset.label + '…';
  $('#levels').replaceChildren();
  for (const object of [...models, proxy].filter(Boolean)) dispose(object);
  models = []; proxy = null;
  render();
  for (const button of $('nav').children) pressed(button, button.dataset.node === candidate.id);
  const loaded = await Promise.all(asset.levels.map(async item => {
    const input = typeof item.scene === 'string' ? Uint8Array.from(atob(item.scene), c => c.charCodeAt(0)).buffer : item.scene;
    const { scene: model } = await loader.parseAsync(input, '');
    let triangles = 0;
    model.traverse(o => {
      if (!o.isMesh) return;
      triangles += (o.geometry.index ?? o.geometry.attributes.position).count / 3;
      if (o.material.userData.normalMapSpace === 'object') o.material.normalMapType = T.ObjectSpaceNormalMap;
    });
    if (triangles !== item.triangles) throw new Error('Unexpected mesh count at ' + item.variant);
    model.userData.hasBranches = hasBranches(model);
    return model;
  }));
  if (serial !== ticket) return loaded.forEach(dispose);
  models = loaded;
  current = asset;
  scene.add(...models);
  if (asset.collisionMesh) { proxy = collision(asset.collisionMesh); scene.add(proxy); }
  $('h1').textContent = candidate.label + (previousBuild ? ' · Previous build' : '');
  $('#key').textContent = asset.key + (asset.generator ? ' · ' + asset.generator : '') + (asset.attach ? ' · ' + asset.attach : '');
  const mesh = asset.collisionMesh;
  $('#collision').textContent = proxy
    ? [mesh.convex === true ? 'Convex hull' : 'Collision mesh', mesh.vertices.length + ' vertices', mesh.triangles.length + ' triangles'].join(' · ')
    : asset.collision === 'none' ? 'Collision · None (walk-through)' : 'Collision · Undeclared';
  const size = new T.Box3().setFromObject(models[0], true).getSize(new T.Vector3());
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
    preview.getContext('2d').drawImage(canvas, (canvas.width - width) / 2, 0, width, canvas.height, 0, 0, 480, preview.height);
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
  $('#baseline').disabled = false;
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
$('#angle').onchange = () => { if (current) { frame(); draw(); } };
$('#reset').onclick = () => {
  $('#angle').value = 'front';
  if (current) { frame(); draw(); }
};
const refresh = (compare = false) => select(compare).catch(error => { $('#status').textContent = error.message; console.error(error); });
$('#baseline').onclick = () => refresh(true);
window.addEventListener('hashchange', () => refresh());
refresh();
