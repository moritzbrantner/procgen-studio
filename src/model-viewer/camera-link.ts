// Camera linking for viewers embedded in the Studio comparison page.
//
// Protocol, same origin only:
// - viewer → parent: { type: 'procgen-studio:camera', position: [x, y, z], target: [x, y, z] }
//   after the person moves the camera;
// - parent → viewer: { type: 'procgen-studio:set-camera', position, target } to follow another viewer.
// A viewer applies a received camera without sending it back. While embedded, the
// document element carries data-embedded="comparison" for a compact layout.

import type { PerspectiveCamera } from 'three';
import type { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export const cameraMessage = 'procgen-studio:camera';
export const setCameraMessage = 'procgen-studio:set-camera';

const vector = (value: unknown): value is [number, number, number] =>
  Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);

/** Link an OrbitControls camera to the parent comparison page. Returns `notify` for programmatic moves made by the person, such as key presses. */
export function linkCamera({ camera, controls, render }: { camera: PerspectiveCamera; controls: OrbitControls; render: () => void }): () => void {
  if (window.parent === window) return () => {};
  // Viewers hide their own chrome under this marker so the canvas fills a comparison card.
  document.documentElement.dataset.embedded = 'comparison';
  let interacting = false;
  const notify = () => window.parent.postMessage({ type: cameraMessage,
    position: camera.position.toArray(), target: controls.target.toArray() }, location.origin);
  controls.addEventListener('start', () => { interacting = true; });
  controls.addEventListener('end', () => { interacting = false; notify(); });
  controls.addEventListener('change', () => { if (interacting) notify(); });
  window.addEventListener('message', event => {
    if (event.origin !== location.origin || event.source !== window.parent) return;
    const { type, position, target } = event.data ?? {};
    if (type !== setCameraMessage || !vector(position) || !vector(target)) return;
    camera.position.fromArray(position);
    controls.target.fromArray(target);
    controls.update();
    render();
  });
  return notify;
}
