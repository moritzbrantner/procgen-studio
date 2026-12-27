import {assemble} from './motion/resources.mjs';
import {doorContact,machine,machinePanel,mechanisms} from './stock-mechanisms.mjs';
import {contactSurface} from './motion/fixture.mjs';
import { motionPanel } from './stock-motion.mjs';
import { roomControls, slidingPanels } from './stock-rooms.mjs';
import * as THREE from 'three';
import { referenceLevel, mipBytes } from './stock-metrics.mjs';
import { densityLayer } from './stock-density.mjs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createGeometryStage, dispose } from './draw.mjs';

const $ = id => document.getElementById(id);
const { parts, districts, motion, models, blobs, spec, worker } = JSON.parse($('library').textContent);
motion.push(...mechanisms(parts));
const workerURL = URL.createObjectURL(new Blob([worker], { type:'text/javascript' }));
const { show, stage, fit } = createGeometryStage($('stage'), 'Assembly preview');
stage.scene.background.set('#343c3c');
stage.scene.children.find(c => c.isGridHelper || c.type === 'GridHelper').visible = false;
const layers = ['weather','rain','soot','wear','oxidation','scratches','trim','warning'];
const family = () => part.key.replace(/-inside$/, '');
const local = () => profile.overrides?.[family()] ?? {};
const options = () => ({ ...profile.defaults, ...local(), layers: {...profile.defaults?.layers, ...local().layers} });
const title = text => text.replace(/(^|[-_])([a-z])/g, (_, space, letter) => (space ? ' ' : '') + letter.toUpperCase());
const problem = error => { $('problem').textContent = error.message; $('state').textContent = 'Preview failed'; };
let summary, player, displayedLevel;
let profile = structuredClone(spec), part, root, materials, paint, atlas, generation = 0, job, timer;
function download(file, blob) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = file;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}
function png(name, pixels, width) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = pixels.length / (4*width);
  const data = new ImageData(new Uint8ClampedArray(pixels.buffer), width, canvas.height);
  canvas.getContext('2d').putImageData(data, 0, 0);
  canvas.onclick = () => canvas.toBlob(blob => download(name + '.png', blob));
  return canvas;
}
function maps() {
  $('maps').replaceChildren();
  $('node-layers').textContent = '';
  if (!paint) return;
  const pixels = paint[$('material').selectedIndex];
  if (!pixels) return;
  const overrides = materials[$('material').selectedIndex].userData.stockLayers;
  if (overrides) {
    const values = Object.entries(overrides).map(([key,v]) => title(key)+' '+Math.round(v*100)+'%');
    $('node-layers').textContent = 'Set by workflow nodes · '+values.join(' · ');
  }
  for (const [field, label] of [['colour','Colour'],['normal','Normal'],['orm','ORM']]) {
    if (!pixels[field]) continue;
    const canvas = png($('material').value + '-' + field, pixels[field], pixels.edge);
    const button = document.createElement('button');
    button.append(canvas, label);
    button.onclick = event => { if (event.target !== canvas) canvas.click(); };
    $('maps').append(button);
  }
}
function applyTextures() {
  for (const [index, material] of materials.entries()) {
    const data = paint[index];
    const previous = new Set([material.map,material.normalMap,material.roughnessMap,material.aoMap]);
    function texture(bytes, colour = false) {
      if (!bytes) return null;
      const map = new THREE.DataTexture(bytes,data.edge,data.edge);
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
  $('state').textContent = 'Profile applied · ' + title(part.options.family ?? part.key);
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
    active.onerror = problem;
    active.onmessage = event => {
      if (job !== active) return;
      ({ materials: paint, atlas } = event.data);
      active.terminate();
      applyTextures();
    };
    active.postMessage({ overrides: materials.map(m => m.userData.stockLayers), names: materials.map(m => m.name.replace(/^Stock /,'')), options: options() });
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
    slider.type = 'range'; slider.min = 0; slider.max = 100;
    slider.value = Math.round((initial ?? 0)*100);
    slider.setAttribute('aria-label',title(name));
    value.textContent = slider.value;
    slider.oninput = () => {
      const row = shared ? (profile.defaults ??= {}) : ((profile.overrides ??= {})[family()] ??= {});
      const field = name === 'weather' ? row : (row.layers ??= {});
      field[name] = Number(slider.value)/100;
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
function overlays() {
  $('switches').replaceChildren();
  function toggle(label, change) {
    const input = document.createElement('input');
    const wrap = document.createElement('label');
    input.type = 'checkbox';
    input.onchange = () => { change(input.checked); stage.render(); };
    wrap.append(input,label);
    $('switches').append(wrap);
  }
  const helpers = new Map();
  for (const contact of part.contacts) {
    const group = new THREE.Group();
    group.visible = false;
    for (const box of contact.boxes ?? [contact]) {
      const bounds = new THREE.Box3(new THREE.Vector3(...box.min),new THREE.Vector3(...box.max));
      const helper = new THREE.Box3Helper(bounds,colours[contact.role]);
      helper.material.depthTest = false;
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
  if (!$('level').selectedIndex) slidingPanels(part, root, helpers, changed => {
    syncPositions(changed);
    stage.render();
  });
  summary += ' · '+median+' px/m median · '+collapsed+' collapsed';
  const display = root.children.filter(node => node.isMesh || node.type==='Object3D');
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
  const matches = [...motion,...parts].filter(p => [p.key,title(p.key),p.options.family,...p.contacts.map(c=>c.role)]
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
function loadModel(level,binary) {
  let model;
  if (binary) {
    model = assemble(level,blobs);
  } else {
    model = structuredClone(models[level.path]);
    for (const image of model.images) image.uri = 'data:image/png;base64,' + blobs[image.uri];
    for (const buffer of model.buffers) buffer.uri = 'data:application/octet-stream;base64,' + blobs[buffer.uri];
  }
  return new GLTFLoader().parseAsync(model,'');
}
const routes = districts.flatMap(district=>district.stops.filter(stop=>stop.key!=='bridge').map(stop=>({
  scene:district.key,
  name:district.seed+' · '+stop.key.replace('-inside','')+' '+(stop.row?'S':'N')+(stop.col+1),
  path:district.path.slice(stop.index-1,stop.index+2),
})));
const preview = {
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
    return (await loadModel(district.levels[0],false)).scene;
  },
};
async function load(keepCamera) {
  if (!keepCamera) {
    player?.dispose();
    player = undefined;
    displayedLevel = undefined;
  }
  const revision = ++generation;
  cancelPaint();
  paint = materials = undefined;
  $('problem').textContent = '';
  $('state').textContent = 'Loading geometry…';
  $('switches').replaceChildren();
  maps();
  const level = part.levels[$('level').selectedIndex];
  let scene;
  const used = new Set();
  let triangles = 0, vertices = 0, draws = 0;
  try {
    const loaded = part.rig
      ? await machine(part.rig,level,async key=>(await loadModel(parts.find(p=>p.key===key).levels[0],false)).scene,dispose)
      : await loadModel(level,part.kind);
    scene = loaded.scene;
    if (revision !== generation) return dispose(scene);
    scene.traverse(node => {
      if (!node.isMesh) return;
      vertices += node.geometry.attributes.position.count;
      triangles += (node.geometry.index?.count ?? node.geometry.attributes.position.count)/3;
      for (const mat of [node.material].flat()) { used.add(mat); draws++; }
    });
    if (part.rig) {
      if (player) player.replace(loaded);
      else player = machinePanel($('itinerary'),loaded,stage.render);
      displayedLevel = level.variant;
    } else if (part.kind) {
      if (level.triangles!==triangles) throw new Error('Triangle count changed during import');
      if (player) player.replace(scene,loaded.animations);
      else player = motionPanel($('itinerary'),part,scene,loaded.animations,stage.render,preview);
      displayedLevel = level.variant;
    }
  } catch (error) {
    if (scene) dispose(scene);
    if (revision !== generation) return;
    if (!player) throw error;
    $('level').value = displayedLevel;
    $('problem').textContent = error.message;
    $('state').textContent = 'Ready · '+part.key+' · '+displayedLevel;
    return;
  }
  root = scene;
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
  show(root,{keepCamera:true});
  if (!keepCamera) home();
  if (part.kind) {
    if (!player.live) $('stats').textContent = summary;
    $('state').textContent = 'Ready · '+part.key+' · '+level.variant;
    return;
  }
  overlays();
  if (part.stops) {
    $('stats').textContent = summary;
    $('state').textContent = 'District loaded · Seed '+part.seed;
  } else repaint();
}
function choose(next) {
  part = next;
  $('level').hidden = Boolean(part.stops || part.rig && part.levels.length===1);
  $('level').setAttribute('aria-label',part.rig?'Gear teeth':'Detail level');
  $('legend').hidden = true;
  $('profile').hidden = $('reset').hidden = $('save').hidden = Boolean(part.stops || part.kind);
  $('itinerary').hidden = !(part.stops || part.kind);
  $('rooms').replaceChildren();
  $('itinerary').replaceChildren();
  for (const button of $('districts').querySelectorAll('button'))
    button.setAttribute('aria-pressed',String(button.dataset.seed === String(part.seed)));
  $('title').textContent = title(part.key);
  $('level').replaceChildren(...part.levels.map((l,i) => new Option(part.rig?l.variant:'LOD '+i,l.variant)));
  for (const button of $('results').children) button.setAttribute('aria-pressed',String(button.textContent === title(part.key)));
  $('scrub').hidden = !part.chain;
  $('distance').max = (part.chain?.levels.at(-2)?.referenceMaxDistance ?? 1)*1.3;
  $('distance').value = 0;
  $('metres').textContent = '0 m';
  if (!part.stops && !part.kind) controls();
  load(false).catch(problem);
}
$('query').oninput = entries;
$('fit').onclick = fit;
$('level').onchange = () => {
  if (part.kind) return load(true).catch(problem);
  const index = $('level').selectedIndex;
  $('distance').value = index ? Math.ceil(part.chain.levels[index-1].referenceMaxDistance*10)/10 : 0;
  $('metres').textContent = $('distance').value+' m';
  load(true).catch(problem);
};
$('distance').oninput = () => {
  const index = referenceLevel(part.chain.levels,Number($('distance').value));
  $('metres').textContent = $('distance').value+' m';
  if (index === $('level').selectedIndex) return;
  $('level').selectedIndex = index;
  load(true).catch(problem);
};
$('scope').onchange = controls;
$('material').onchange = maps;
$('light').onchange = () => {
  const [colour,intensity,exposure] = [[0xffedce,3,1.15],[0xc4dcff,1.6,1],[0xffb15a,4,.78]][$('light').selectedIndex];
  stage.sun.color.set(colour); stage.sun.intensity = intensity;
  stage.renderer.toneMappingExposure = exposure;
  stage.render();
};
$('inherit').onclick = () => { delete profile.overrides[family()]; controls(); repaint(); };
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
    button.dataset.seed = district.seed;
    button.textContent = 'Seed '+district.seed;
    button.onclick = () => choose(district);
    $('districts').append(button);
  }
}
entries();
choose(parts.find(p => p.key==='boiler') ?? parts[0]);
