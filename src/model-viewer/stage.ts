import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { linkCamera } from './camera-link.ts';

/** An element the viewer's own page is known to have. */
export function find<Kind extends HTMLElement = HTMLElement>(selector: string): Kind {
  const element = document.querySelector<Kind>(selector);
  if (!element) throw new Error('The page has no ' + selector);
  return element;
}
/** A parsed glTF document for `GLTFLoader.parseAsync`, which takes one although its types name only text and bytes. */
export const parsedGltf = (document: object) => document as unknown as string;
/** The data a viewer page embeds as JSON. */
export const embedded = <Data>(selector: string): Data => JSON.parse(find(selector).textContent ?? 'null');

// A rendering surface shared by model inspectors. Domain-specific selection and
// framing stay with the caller; this owns only rendering and camera input.
export type ModelStage = ReturnType<typeof createModelStage>;
export function createModelStage(viewport: HTMLElement, label: string) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  viewport.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#d9dfd9');
  scene.add(new THREE.HemisphereLight(0xe9f3ff, 0x746550, 2));
  const sun = new THREE.DirectionalLight(0xffedce, 3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.00015;
  scene.add(sun, sun.target);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 10000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = false;
  const singleView = () => renderer.render(scene, camera);
  let draw = singleView;
  const setView = (view = singleView) => { draw = view; };
  const render = () => { if (!viewport.hidden) draw(); };
  const resize = () => {
    if (!viewport.clientWidth || !viewport.clientHeight) return;
    camera.aspect = viewport.clientWidth / viewport.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(viewport.clientWidth, viewport.clientHeight, false);
    render();
  };
  controls.addEventListener('change', render);
  const shareCamera = linkCamera({ camera, controls, render });
  renderer.domElement.tabIndex = 0;
  renderer.domElement.setAttribute('aria-label', label);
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
    shareCamera();
  });
  new ResizeObserver(resize).observe(viewport);
  return { renderer, scene, camera, controls, sun, render, resize, setView };
}
