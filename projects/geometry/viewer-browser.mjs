import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createModelStage } from '../../src/model-viewer/stage.mjs';
import { cloudPoints, curvePolylines } from './sidecar.mjs';

const data = JSON.parse(document.querySelector('#geometry-data').textContent);
const list = document.querySelector('#list');
const status = document.querySelector('#status');
const title = document.querySelector('#title');
const summary = document.querySelector('#summary');
const downloads = document.querySelector('#downloads');
const viewport = document.querySelector('#viewport');
document.querySelector('#notices').textContent = data.notices.join('\n');
const stage = createModelStage(viewport, '3D geometry. Drag to orbit, scroll to zoom, or use arrow keys to rotate.');
const { scene, camera, controls, sun, render } = stage;
const grid = new THREE.GridHelper(20, 20, 0x7d8e82, 0xb5c4ba);
grid.position.y = -0.002;
scene.add(grid);
sun.position.set(-5, 10, 7);
Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 10, bottom: -10, near: 0.1, far: 40 });
camera.near = 0.01; camera.far = 500;
const direction = new THREE.Vector3(0.2, 0.45, 1).normalize();
const curveColour = 0x1f5fbf, pointColour = 0xc2410c;
let selected, content, bounds, sequence = 0;

function dispose(root) {
  root.traverse(object => {
    object.geometry?.dispose();
    for (const material of [object.material].flat().filter(Boolean)) {
      for (const value of Object.values(material)) if (value?.isTexture) value.dispose();
      material.dispose();
    }
  });
}

function vectors(points) {
  return new THREE.BufferGeometry().setFromPoints(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
}

/** The point cloud and the curves of one sidecar as three.js objects: points as dots, each curve as a line. */
function sidecarObjects(sidecar) {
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
document.querySelector('#fit').addEventListener('click', fit);

function link(href, text, name) {
  const anchor = document.createElement('a');
  anchor.href = href; anchor.textContent = text; anchor.setAttribute('download', name);
  return anchor;
}

function drawList() {
  list.replaceChildren();
  for (const node of data.nodes) {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'item'; button.setAttribute('aria-pressed', String(node === selected));
    const name = document.createElement('span');
    name.textContent = node.label;
    if (node.cache) {
      const badge = document.createElement('span');
      badge.className = 'cache ' + node.cache; badge.textContent = node.cache === 'hit' ? 'cache hit' : 'ran';
      name.append(badge);
    }
    const detail = document.createElement('small');
    detail.textContent = node.group ? `${node.group} · ${node.id}` : `${node.starter} · ${node.id}`;
    button.append(name, detail);
    button.addEventListener('click', () => { location.hash = 'node=' + encodeURIComponent(node.id); });
    list.append(button);
  }
}

async function select(node) {
  selected = node; const current = ++sequence;
  drawList();
  title.textContent = node.group && node.group !== node.label ? `${node.label} · ${node.group}` : node.label;
  summary.replaceChildren();
  downloads.replaceChildren();
  const items = document.createElement('ul');
  for (const output of node.outputs) {
    const item = document.createElement('li');
    item.textContent = `${output.socket}: ${output.description}`;
    items.append(item);
    const stem = `${node.id}-${output.socket.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    downloads.append(link(output.glbPath, `${output.socket} GLB`, stem + '.glb'));
    if (output.sidecarPath) downloads.append(link(output.sidecarPath, `${output.socket} sidecar`, stem + '.geometry.json'));
  }
  if (node.receipt) downloads.append(link(node.receipt, 'Receipt', `${node.id}.geometry-nodes.receipt.json`));
  if (node.generationReceipt) downloads.append(link(node.generationReceipt, 'Generation receipt', `${node.id}.generation.receipt.json`));
  const facts = document.createElement('p');
  facts.textContent = node.cacheKey ? `Cache ${node.cache} · key ${node.cacheKey.slice(0, 16)}…` : 'Committed starter geometry';
  summary.append(items, facts);
  if (content) { scene.remove(content); dispose(content); content = undefined; }
  status.textContent = 'Loading geometry…';
  render();
  try {
    const root = new THREE.Group();
    for (const output of node.outputs) {
      const bytes = Uint8Array.from(atob(output.glb), c => c.charCodeAt(0));
      const gltf = await new GLTFLoader().parseAsync(bytes.buffer, '');
      if (output.material) {
        // A material output has no mesh, so its plain look is shown on a ball.
        const ball = new THREE.Mesh(new THREE.SphereGeometry(0.5, 64, 32), await gltf.parser.getDependency('material', 0));
        ball.position.y = 0.5;
        ball.castShadow = ball.receiveShadow = true;
        root.add(ball);
        continue;
      }
      gltf.scene.traverse(object => {
        if (!object.isMesh) return;
        object.castShadow = true; object.receiveShadow = true;
        // glTF has no field for an object-space normal map; Asset Tooling's bakes mark the material.
        for (const material of [object.material].flat()) if (material.userData.normalMapSpace === 'object') material.normalMapType = THREE.ObjectSpaceNormalMap;
      });
      root.add(gltf.scene);
      if (output.sidecar) root.add(sidecarObjects(output.sidecar));
    }
    if (current !== sequence) { dispose(root); return; }
    content = root;
    scene.add(root);
    bounds = new THREE.Box3().setFromObject(root);
    status.textContent = bounds.isEmpty() ? 'This node produced empty geometry.'
      : node.outputs.some(output => output.material) ? 'Plain colour on a ball. The pattern appears on a mesh after Set Material and Bake Maps.' : '';
    fit();
  } catch (error) {
    if (current === sequence) status.textContent = `Unable to display the geometry: ${error.message}`;
  }
}

function fromHash() {
  const id = decodeURIComponent(/(?:^#|&)node=([^&]+)/.exec(location.hash)?.[1] ?? '');
  return data.nodes.find(node => node.id === id);
}
window.addEventListener('hashchange', () => { const node = fromHash(); if (node) select(node); });
controls.target.set(0, 0.5, 0);
camera.position.copy(controls.target).addScaledVector(direction, 6);
controls.update();
stage.resize();
drawList();
const initial = fromHash() ?? [...data.nodes].reverse().find(node => node.group) ?? data.nodes[0];
if (initial) select(initial);
