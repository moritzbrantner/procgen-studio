import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const viewport = document.querySelector('#viewport');
const status = document.querySelector('#status');
const modelButton = document.querySelector('#model-tab');
const planButton = document.querySelector('#plan-tab');
const plan = document.querySelector('#plan');
let renderer, controls, camera, scene;

function render() {
  if (renderer && scene && camera && !viewport.hidden) renderer.render(scene, camera);
}

function showPlan(show) {
  viewport.hidden = show;
  plan.hidden = !show;
  modelButton.setAttribute('aria-pressed', String(!show));
  planButton.setAttribute('aria-pressed', String(show));
  if (!show && renderer) resize();
}
modelButton.addEventListener('click', () => showPlan(false));
planButton.addEventListener('click', () => showPlan(true));

function resize() {
  const { clientWidth: width, clientHeight: height } = viewport;
  if (!width || !height) return;
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height, false);
  render();
}

try {
  const bytes = Uint8Array.from(atob(document.querySelector('#model-data').textContent.trim()), c => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: 'model/gltf-binary' }));
  document.querySelector('#download').href = url;
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  viewport.appendChild(renderer.domElement);
  scene = new THREE.Scene();
  scene.background = new THREE.Color('#d9dfd9');
  scene.add(new THREE.HemisphereLight(0xe9f3ff, 0x746550, 2));
  const sun = new THREE.DirectionalLight(0xffedce, 3);
  sun.position.set(6, 12, 8);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.00015;
  scene.add(sun);
  camera = new THREE.PerspectiveCamera(40, 1, 0.01, 10000);
  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = false;
  const gltf = await new GLTFLoader().loadAsync(url);
  scene.add(gltf.scene);
  const planData = JSON.parse(document.querySelector('#viewer-plan').textContent);
  const roofItems = new Map((planData.items || []).map((item, index) => [index, item.key?.replace('outpost.kit.', '')]).filter(([, key]) => key === 'roof' || key === 'roof-verge'));
  gltf.scene.traverse(object => {
    if (object.isMesh) { object.castShadow = true; object.receiveShadow = true; }
  });
  const roofNodeIndices = gltf.parser.json.nodes.flatMap((node, index) => {
    const match = /^(\d+)\.(roof|roof-verge)$/.exec(node.name || '');
    return match && roofItems.get(Number(match[1])) === match[2] && node.children?.length ? [index] : [];
  });
  const roofBranches = await Promise.all(roofNodeIndices.map(index => gltf.parser.getDependency('node', index)));
  if (roofBranches.length) {
    const roofButton = document.querySelector('#roof');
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
  controls.addEventListener('change', render);
  document.querySelector('#reset').addEventListener('click', () => {
    if (viewport.hidden) showPlan(false);
    fit();
  });
  renderer.domElement.tabIndex = 0;
  renderer.domElement.setAttribute('aria-label', '3D house model. Drag to orbit, scroll to zoom, or use arrow keys to rotate.');
  renderer.domElement.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const offset = camera.position.clone().sub(controls.target);
    const spherical = new THREE.Spherical().setFromVector3(offset);
    if (event.key === 'ArrowLeft') spherical.theta -= 0.15;
    if (event.key === 'ArrowRight') spherical.theta += 0.15;
    if (event.key === 'ArrowUp') spherical.phi -= 0.15;
    if (event.key === 'ArrowDown') spherical.phi += 0.15;
    spherical.makeSafe();
    camera.position.copy(controls.target).add(offset.setFromSpherical(spherical));
    controls.update();
  });
  new ResizeObserver(resize).observe(viewport);
  resize();
  fit();
  status.textContent = '';
} catch (error) {
  status.textContent = `Unable to display the model: ${error.message}. You can still open the plan or download the GLB.`;
}
