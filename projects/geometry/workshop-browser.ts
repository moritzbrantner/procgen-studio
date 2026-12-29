import {assemble} from './motion/resources.ts';
import {doorContact,machine,machinePanel,mechanisms} from './stock-mechanisms.ts';
import {contactSurface} from './motion/fixture.ts';
import { motionPanel } from './stock-motion.ts';
import { roomControls, slidingPanels } from './stock-rooms.ts';
import * as THREE from 'three';
import { referenceLevel, mipBytes } from './stock-metrics.ts';
import { densityLayer } from './stock-density.ts';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createGeometryStage, dispose } from './draw.ts';
import { embedded, find, parsedGltf } from '../../src/model-viewer/stage.ts';
import { messageOf } from '../../src/project.ts';
import type { Atlas, Surface } from 'stock-surface';
import type { MotionOptions, MotionPanel } from './stock-motion.ts';
import type { Painted, PaintRequest } from './stock-paint.ts';
import type { Box, Contact, Item, Level, SurfaceOptions, WorkshopData } from './workshop.ts';
import type { Route } from './motion/trace.ts';

/** The page's controls that are more than a plain element. Any other ID is an HTMLElement. */
type Controls = {
  query: HTMLInputElement; distance: HTMLInputElement; metres: HTMLOutputElement; level: HTMLSelectElement; light: HTMLSelectElement;
  scope: HTMLSelectElement; material: HTMLSelectElement; inherit: HTMLButtonElement;
};
const $ = <Id extends string>(id: Id) => find<Id extends keyof Controls ? Controls[Id] : HTMLElement>('#'+id);
const { parts, districts, motion, models, blobs, spec, worker } = embedded<WorkshopData>('#library');
motion.push(...mechanisms(parts));
const workerURL = URL.createObjectURL(new Blob([worker], { type:'text/javascript' }));
const { show, stage, fit } = createGeometryStage($('stage'), 'Assembly preview');
stage.scene.background = new THREE.Color('#343c3c');
for (const child of stage.scene.children) if (child instanceof THREE.GridHelper) child.visible = false;
const layers = ['weather','rain','soot','wear','oxidation','scratches','trim','warning'];
const family = () => part.key.replace(/-inside$/, '');
const local = () => profile.overrides?.[family()] ?? {};
const options = (): SurfaceOptions => ({ ...profile.defaults, ...local(), layers: {...profile.defaults?.layers, ...local().layers} });
const title = (text: string) => text.replace(/(^|[-_])([a-z])/g, (_, space: string, letter: string) => (space ? ' ' : '') + letter.toUpperCase());
const problem = (error: unknown) => { $('problem').textContent = messageOf(error); $('state').textContent = 'Preview failed'; };
const initial = parts.find(p => p.key==='boiler') ?? parts[0];
if (!initial) throw new Error('This Workshop has no assemblies.');
let summary = '', player: MotionPanel | undefined, mechanism: ReturnType<typeof machinePanel> | undefined, displayedLevel: string | undefined;
let profile = structuredClone(spec), part: Item = initial;
let materials: THREE.MeshStandardMaterial[] | undefined, paint: Surface[] | undefined, atlas: Atlas | undefined;
let generation = 0, job: Worker | undefined, timer: ReturnType<typeof setTimeout> | undefined;
function download(file: string, blob: Blob) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = file;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}
function png(name: string, pixels: Uint8Array<ArrayBuffer>, width: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = pixels.length / (4*width);
  const data = new ImageData(new Uint8ClampedArray(pixels.buffer), width, canvas.height);
  canvas.getContext('2d')?.putImageData(data, 0, 0);
  canvas.onclick = () => canvas.toBlob(blob => { if (blob) download(name + '.png', blob); });
  return canvas;
}
function maps() {
  $('maps').replaceChildren();
  $('node-layers').textContent = '';
  if (!paint || !materials) return;
  const pixels = paint[$('material').selectedIndex];
  if (!pixels) return;
  const overrides: Record<string, number> | undefined = materials[$('material').selectedIndex]?.userData.stockLayers;
  if (overrides) {
    const values = Object.entries(overrides).map(([key,v]) => title(key)+' '+Math.round(v*100)+'%');
    $('node-layers').textContent = 'Set by workflow nodes · '+values.join(' · ');
  }
  for (const [field, label] of [['colour','Colour'],['normal','Normal'],['orm','ORM']] as const) {
    const channel = pixels[field];
    if (!channel) continue;
    const canvas = png($('material').value + '-' + field, channel, pixels.edge);
    const button = document.createElement('button');
    button.append(canvas, label);
    button.onclick = event => { if (event.target !== canvas) canvas.click(); };
    $('maps').append(button);
  }
}
function applyTextures() {
  if (!materials || !paint) return;
  for (const [index, material] of materials.entries()) {
    const data = paint[index];
    if (!data) throw new Error('No surface for '+material.name);
    const { edge } = data;
    const previous = new Set([material.map,material.normalMap,material.roughnessMap,material.aoMap]);
    function texture(bytes: Uint8Array<ArrayBuffer> | undefined, colour = false) {
      if (!bytes) return null;
      const map = new THREE.DataTexture(bytes,edge,edge);
      if (colour) map.colorSpace = THREE.SRGBColorSpace;
      map.wrapS = map.wrapT = THREE.RepeatWrapping;
      map.generateMipmaps = true;
      map.minFilter = THREE.LinearMipmapLinearFilter;
      map.magFilter = THREE.LinearFilter;
      map.needsUpdate = true;
      return map;
    }
    material.map = texture(data.colour,true);
    if (material.emissiveMap) material.emissiveMap = material.map;
    material.normalMap = texture(data.normal);
    material.roughnessMap = material.metalnessMap = texture(data.orm);
    material.aoMap = options().weather || Object.values({...options().layers,...material.userData.stockLayers}).some(Boolean) ? material.roughnessMap : null;
    material.needsUpdate = true;
    for (const old of previous) old?.dispose();
  }
  const bytes = paint.reduce((n,m) => n + (m.orm ? 3 : 2)*mipBytes(m.edge),0);
  $('stats').textContent = summary+' · '+(bytes/1048576).toFixed(1)+' MiB RGBA maps with mips';
  maps();
  stage.render();
  $('state').textContent = 'Profile applied · ' + title(part.options?.family ?? part.key);
}
function cancelPaint() {
  clearTimeout(timer);
  job?.terminate();
}
function repaint() {
  cancelPaint();
  if (!materials) return;
  $('state').textContent = 'Updating surfaces…';
  timer = setTimeout(() => {
    const active = job = new Worker(workerURL);
    active.onerror = event => problem(event.message);
    active.onmessage = (event: MessageEvent<Painted>) => {
      if (job !== active) return;
      ({ materials: paint, atlas } = event.data);
      active.terminate();
      applyTextures();
    };
    if (!materials) return;
    const request: PaintRequest = { overrides: materials.map(m => m.userData.stockLayers), names: materials.map(m => m.name.replace(/^Stock /,'')), options: options() };
    active.postMessage(request);
  }, 85);
}
function controls() {
  const shared = $('scope').value === 'shared';
  const values = shared ? profile.defaults ?? {} : options();
  $('inherit').disabled = !profile.overrides?.[family()];
  $('layers').replaceChildren();
  for (const name of layers) {
    const label = document.createElement('label');
    const slider = document.createElement('input'), value = document.createElement('output');
    const initial = name === 'weather' ? values.weather : values.layers?.[name];
    const inherited = name === 'weather' ? local().weather : local().layers?.[name];
    slider.type = 'range'; slider.min = '0'; slider.max = '100';
    slider.value = String(Math.round((initial ?? 0)*100));
    slider.setAttribute('aria-label',title(name));
    value.textContent = slider.value;
    slider.oninput = () => {
      const row = shared ? (profile.defaults ??= {}) : ((profile.overrides ??= {})[family()] ??= {});
      const chosen = Number(slider.value)/100;
      if (name === 'weather') row.weather = chosen;
      else (row.layers ??= {})[name] = chosen;
      $('inherit').disabled = !profile.overrides?.[family()];
      value.textContent = slider.value;
      repaint();
    };
    label.append(title(name),slider,value);
    if (shared && inherited !== undefined) {
      label.title = 'This family has a local override. Switch to Current family to edit it.';
      slider.disabled = true;
    }
    $('layers').append(label);
  }
}
const colours = {collision:0x5ae8ff,hit:0xff784c,hurt:0xf292dd,path:0xf6d66e};
/** The boxes of a solid that is one box or several. */
function boxesOf({ boxes, min, max }: Contact): Box[] {
  return boxes ?? (min && max ? [{ min, max }] : []);
}
function overlays(root: THREE.Object3D, materials: THREE.MeshStandardMaterial[]) {
  $('switches').replaceChildren();
  function toggle(label: string, change: (on: boolean) => void) {
    const input = document.createElement('input');
    const wrap = document.createElement('label');
    input.type = 'checkbox';
    input.onchange = () => { change(input.checked); stage.render(); };
    wrap.append(input,label);
    $('switches').append(wrap);
  }
  const helpers = new Map<string, THREE.Box3Helper>();
  for (const contact of part.contacts) {
    const group = new THREE.Group();
    group.visible = false;
    for (const box of boxesOf(contact)) {
      const bounds = new THREE.Box3(new THREE.Vector3(...box.min),new THREE.Vector3(...box.max));
      const helper = new THREE.Box3Helper(bounds,colours[contact.role]);
      for (const material of [helper.material].flat()) material.depthTest = false;
      helper.renderOrder = 5;
      if (box.id) helpers.set(box.id, helper);
      group.add(helper);
    }
    root.add(group);
    toggle(title(contact.role), visible => group.visible = visible);
  }
  if (part.path) {
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(part.path.map(p => new THREE.Vector3(...p))),
      new THREE.LineBasicMaterial({ color:colours.path, depthTest:false }));
    line.visible = false; line.renderOrder = 6;
    root.add(line);
    toggle('Walk route', visible => line.visible = visible);
  }
  const { layer, median, collapsed, syncPositions } = densityLayer(root);
  if (!$('level').selectedIndex && part.sliders) slidingPanels(part, root, helpers, changed => {
    syncPositions(changed);
    stage.render();
  });
  summary += ' · '+median+' px/m median · '+collapsed+' collapsed';
  const display = root.children.filter(node => node instanceof THREE.Mesh || node.type==='Object3D');
  root.add(layer);
  $('legend').hidden = true;
  toggle('UV density', on => {
    $('legend').hidden = !on;
    layer.visible = on;
    for (const mesh of display) mesh.visible = !on;
  });
  toggle('Wireframe', on => materials.forEach(m => m.wireframe = on));
}
function entries() {
  const query = $('query').value.toLowerCase();
  const matches = [...motion,...parts].filter(p => [p.key,title(p.key),p.options.family ?? '',...p.contacts.map(c=>c.role)]
    .join(' ').toLowerCase().includes(query));
  $('results').replaceChildren();
  $('count').textContent = matches.length + (motion.length ? ' assets' : ' assemblies');
  for (const item of matches) {
    const button = document.createElement('button');
    button.textContent = title(item.key);
    button.setAttribute('aria-pressed',String(item===part));
    button.onclick = () => choose(item);
    $('results').append(button);
  }
}
function loadModel(level: Level | undefined,binary: boolean) {
  if (!level) throw new Error('This assembly has no such level');
  let model: ArrayBuffer | string;
  if (binary) {
    model = assemble(level,blobs);
  } else {
    const stored = models[level.path];
    if (!stored) throw new Error('Missing model '+level.path);
    const document = structuredClone(stored);
    for (const image of document.images) image.uri = 'data:image/png;base64,' + blobs[image.uri];
    for (const buffer of document.buffers) buffer.uri = 'data:application/octet-stream;base64,' + blobs[buffer.uri];
    model = parsedGltf(document);
  }
  return new GLTFLoader().parseAsync(model,'');
}
const routes: Route[] = districts.flatMap(district=>district.stops.filter(stop=>stop.key!=='bridge').map(stop=>({
  scene:district.key,
  name:district.seed+' · '+stop.key.replace('-inside','')+' '+(stop.row?'S':'N')+(stop.col+1),
  path:district.path.slice(stop.index-1,stop.index+2),
})));
/** One assembly's finest level, by the assembly's key. */
async function loadPart(key: string) {
  return (await loadModel(parts.find(p=>p.key===key)?.levels[0],false)).scene;
}
const preview: MotionOptions = {
  stage, routes, release:dispose, save:download,
  restoreSummary() { $('stats').textContent = summary; },
  async fixture(key,surface,operation) {
    const {part,box} = contactSurface(parts,key,surface);
    const {scene} = await loadModel(part.levels[0],false);
    const target = operation==='push' ? doorContact(key,scene) : {root:scene};
    return {...target,surface:new THREE.Box3(new THREE.Vector3(...box.min),new THREE.Vector3(...box.max))};
  },
  async load(route) {
    const district = districts.find(item=>item.key===route.scene);
    return (await loadModel(district?.levels[0],false)).scene;
  },
};
async function load(keepCamera: boolean) {
  if (!keepCamera) {
    player?.dispose();
    mechanism?.dispose();
    player = mechanism = undefined;
    displayedLevel = undefined;
  }
  const revision = ++generation;
  cancelPaint();
  paint = materials = undefined;
  $('problem').textContent = '';
  $('state').textContent = 'Loading geometry…';
  $('switches').replaceChildren();
  maps();
  const { selectedIndex } = $('level'), shown = part.levels[selectedIndex]?.variant;
  let scene: THREE.Object3D | undefined;
  const used = new Set<THREE.MeshStandardMaterial>();
  let triangles = 0, vertices = 0, draws = 0;
  try {
    const built = part.rig ? await machine(part.rig,part.levels[selectedIndex] ?? {},loadPart,dispose) : undefined;
    const level = part.rig ? undefined : part.levels[selectedIndex];
    const loaded = built ? undefined : await loadModel(level,part.kind !== undefined);
    const model: THREE.Object3D | undefined = built?.scene ?? loaded?.scene;
    if (!model) throw new Error('This level has no scene');
    scene = model;
    if (revision !== generation) return dispose(model);
    model.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return;
      const count = node.geometry.getAttribute('position').count;
      vertices += count;
      triangles += (node.geometry.index?.count ?? count)/3;
      for (const mat of [node.material].flat()) { used.add(mat); draws++; }
    });
    if (built) {
      if (mechanism) mechanism.replace(built);
      else mechanism = machinePanel($('itinerary'),built,stage.render);
      displayedLevel = shown;
    } else if (loaded && (part.kind === 'resident' || part.kind === 'habitat')) {
      if (level?.triangles!==triangles) throw new Error('Triangle count changed during import');
      if (player) player.replace(model,loaded.animations);
      else player = motionPanel($('itinerary'),part,model,loaded.animations,stage.render,preview);
      displayedLevel = shown;
    }
  } catch (error) {
    if (scene) dispose(scene);
    if (revision !== generation) return;
    if ((!player && !mechanism) || displayedLevel === undefined) throw error;
    $('level').value = displayedLevel;
    $('problem').textContent = messageOf(error);
    $('state').textContent = 'Ready · '+part.key+' · '+displayedLevel;
    return;
  }
  materials = [...used];
  summary = [triangles.toLocaleString()+' triangles',vertices.toLocaleString()+' vertices',
    used.size+' materials',draws+' primitives'].join('   ·   ');
  $('material').replaceChildren(...materials.map(m => new Option(m.name.replace(/^Stock /,''),m.name)));
  function home() {
    const {camera,controls,render} = stage;
    const direction = part.stops ? new THREE.Vector3(-1,.94,-.46) : new THREE.Vector3(.2,.45,1);
    camera.position.copy(controls.target).add(direction);
    fit();
    if (part.stops) {
      camera.position.lerp(controls.target,.12);
      controls.target.y -= 2.5;
      camera.position.y -= 2.5;
      controls.update();
      render();
    }
  }
  if (!player?.live) {
    $('fit').onclick = home;
    roomControls(part,stage,home);
  }
  show(scene,{keepCamera:true});
  if (!keepCamera) home();
  if (part.kind) {
    if (!player?.live) $('stats').textContent = summary;
    $('state').textContent = 'Ready · '+part.key+' · '+shown;
    return;
  }
  overlays(scene, materials);
  if (part.stops) {
    $('stats').textContent = summary;
    $('state').textContent = 'District loaded · Seed '+part.seed;
  } else repaint();
}
function choose(next: Item) {
  part = next;
  $('level').hidden = Boolean(part.stops || (part.rig && part.levels.length===1));
  $('level').setAttribute('aria-label',part.rig?'Gear teeth':'Detail level');
  $('legend').hidden = true;
  $('profile').hidden = $('reset').hidden = $('save').hidden = Boolean(part.stops || part.kind);
  $('itinerary').hidden = !(part.stops || part.kind);
  $('rooms').replaceChildren();
  $('itinerary').replaceChildren();
  const seed = part.stops ? String(part.seed) : undefined;
  for (const button of $('districts').querySelectorAll('button'))
    button.setAttribute('aria-pressed',String(button.dataset.seed === seed));
  $('title').textContent = title(part.key);
  $('level').replaceChildren(...part.levels.map((l,i) => new Option(part.rig?l.variant:'LOD '+i,l.variant)));
  for (const button of $('results').children) button.setAttribute('aria-pressed',String(button.textContent === title(part.key)));
  $('scrub').hidden = !part.chain;
  $('distance').max = String((part.chain?.levels.at(-2)?.referenceMaxDistance ?? 1)*1.3);
  $('distance').value = '0';
  $('metres').textContent = '0 m';
  if (!part.stops && !part.kind) controls();
  load(false).catch(problem);
}
$('query').oninput = entries;
$('fit').onclick = fit;
$('level').onchange = () => {
  if (part.kind) return load(true).catch(problem);
  const index = $('level').selectedIndex;
  const nearer = part.chain?.levels[index-1]?.referenceMaxDistance;
  $('distance').value = String(nearer ? Math.ceil(nearer*10)/10 : 0);
  $('metres').textContent = $('distance').value+' m';
  load(true).catch(problem);
};
$('distance').oninput = () => {
  if (!part.chain) return;
  const index = referenceLevel(part.chain.levels,Number($('distance').value));
  $('metres').textContent = $('distance').value+' m';
  if (index === $('level').selectedIndex) return;
  $('level').selectedIndex = index;
  load(true).catch(problem);
};
$('scope').onchange = controls;
$('material').onchange = maps;
$('light').onchange = () => {
  const daylight = [0xffedce,3,1.15] as const;
  const [colour,intensity,exposure] = [daylight,[0xc4dcff,1.6,1] as const,[0xffb15a,4,.78] as const][$('light').selectedIndex] ?? daylight;
  stage.sun.color.set(colour); stage.sun.intensity = intensity;
  stage.renderer.toneMappingExposure = exposure;
  stage.render();
};
$('inherit').onclick = () => { delete profile.overrides?.[family()]; controls(); repaint(); };
$('reset').onclick = () => { profile = structuredClone(spec); controls(); repaint(); };
$('save').onclick = () => download('profile.json',new Blob([JSON.stringify(profile,null,2)],{type:'application/json'}));
$('atlas').onclick = () => { if (atlas) png(atlas.tiles.join('-'),atlas.rgba,atlas.resolution).click(); };
if (districts.length) {
  const heading = document.createElement('h2');
  heading.textContent = 'Districts';
  $('districts').hidden = false;
  $('districts').append(heading);
  for (const district of districts) {
    const button = document.createElement('button');
    button.dataset.seed = String(district.seed);
    button.textContent = 'Seed '+district.seed;
    button.onclick = () => choose(district);
    $('districts').append(button);
  }
}
entries();
choose(initial);
