// The page inside the editor's preview pane. The pane posts the outputs to show; this page fetches their files, draws
// them as the run's inspector does (draw.mjs) and answers when the picture is there. The camera stays where the person
// left it between updates; a picture that cannot be drawn leaves the last one in place.
import { createGeometryStage, dispose, outputObjects } from './draw.mjs';

const status = document.querySelector('#status');
const view = createGeometryStage(document.querySelector('#viewport'), '3D preview. Drag to orbit, scroll to zoom, or use arrow keys to rotate.');
const origin = location.origin;
const tell = message => parent.postMessage(message, origin);
let sequence = 0, framed = false;

async function fetched(path, parse) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`The preview file ${path} is gone (HTTP ${response.status})`);
  return parse(response);
}

async function show({ id, outputs }) {
  const current = ++sequence;
  try {
    const loaded = await Promise.all(outputs.map(async output => ({
      material: output.material === true,
      glb: await fetched(output.model, response => response.arrayBuffer()),
      sidecar: output.sidecar ? await fetched(output.sidecar, response => response.json()) : null,
    })));
    const root = await outputObjects(loaded);
    // A newer request arrived while this one loaded: the newer one is drawn.
    if (current !== sequence) { dispose(root); return; }
    const { empty } = view.show(root, { keepCamera: framed });
    framed ||= !empty;
    // Read the current frame before WebGL discards its buffer. No second renderer or background previews.
    const picture = document.createElement('canvas');
    const source = view.stage.renderer.domElement;
    picture.width = 160;
    picture.height = Math.min(160, Math.max(1, Math.round(160 * source.height / source.width)));
    picture.getContext('2d').drawImage(source, 0, 0, picture.width, picture.height);
    const thumbnail = picture.toDataURL('image/webp', .82);
    let triangles = 0;
    root.traverseVisible(object => {
      if (!object.isMesh) return;
      const geometry = object.geometry;
      triangles += (geometry.index ?? geometry.attributes.position).count / 3 * (object.isInstancedMesh ? object.count : 1);
    });
    status.textContent = empty ? 'This node produced empty geometry.'
      : outputs.some(output => output.material) ? 'Plain colour on a ball. The pattern appears on a mesh after Set Material and Bake Maps.' : '';
    // The camera goes with the answer, so the pane can tell that an update left it where the person put it.
    const { camera, controls } = view.stage;
    const place = { position: camera.position.toArray(), target: controls.target.toArray() };
    // Answer after the browser has painted: that is when the person sees the change.
    requestAnimationFrame(() => requestAnimationFrame(() => tell({ type: 'procgen-studio:preview-shown', id, empty, camera: place, thumbnail, triangles: outputs.some(o => o.material) ? undefined : triangles })));
  } catch (error) {
    if (current === sequence) tell({ type: 'procgen-studio:preview-failed', id, error: error instanceof Error ? error.message : String(error) });
  }
}

window.addEventListener('message', event => {
  if (event.origin !== origin || event.source !== parent) return;
  const message = event.data;
  if (message?.type === 'procgen-studio:preview-show' && Array.isArray(message.outputs)) void show(message);
  else if (message?.type === 'procgen-studio:preview-fit') { view.fit(); framed = true; }
});
tell({ type: 'procgen-studio:preview-ready' });
