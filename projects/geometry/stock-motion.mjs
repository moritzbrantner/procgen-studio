import { expression } from './motion/expression.ts';
import { station } from './motion/station.ts';
import { overlayClips, orientBoundary } from './motion/overlay.ts';
import { review, soles } from './motion/support.ts';
import { liveMotion } from './motion/live.ts';
import * as THREE from 'three';
import { playbackControls } from './stock-playback.ts';

const plants = HAS_HABITAT ? require('./stock-wind.mjs') : undefined;

function guides(root) {
  const groups = new Map();
  root.traverse(node => {
    const {role,shape,radius} = node.userData;
    if (!role) return;
    const geometry = shape==='sphere' ? new THREE.SphereGeometry(radius,12,8) : new THREE.BoxGeometry(2,2,2);
    const guide = new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({
      color:role==='hit'?0xff8a49:0xff9ec5,wireframe:true,depthTest:false,transparent:true,opacity:.65,
    }));
    guide.visible = false;
    guide.renderOrder = 5;
    if (!groups.has(role)) groups.set(role,[]);
    groups.get(role).push({node,guide});
  });
  for (const items of groups.values()) {
    for (const {node,guide} of items) node.add(guide);
  }
  return groups;
}

// The controls and clock belong to the selected asset. Only the binding changes with detail.
function bindLevel(root,animations,resident,field) {
  if (!resident) {
    if (!plants) throw new Error('No bundled vegetation');
    return plants.foliage(root,field);
  }
  const detail = expression(root);
  const clips = new Map(animations.map(clip => [clip.name,clip]));
  if (!clips.size || animations.some(clip => !(clip.duration>0))) throw new Error('Missing motion clips');
  const mixer = new THREE.AnimationMixer(root);
  let action, base, orient;
  const overlays = new Map();
  return {
    root, clips, groups:guides(root), points:soles(root),
    clear:detail.clear,
    select(name,mask) {
      detail.clear();
      base?.stop();
      base = undefined;
      action?.stop();
      let pose = clips.get(name);
      orient = mask && orientBoundary(root,pose,mask);
      if (mask) {
        if (!overlays.has(name)) overlays.set(name,overlayClips(clips.get('Walk_Loop'),pose,mask));
        const [walk,upper] = overlays.get(name);
        base = mixer.clipAction(walk).reset().play();
        pose = upper;
      }
      action = mixer.clipAction(pose).reset().play();
    },
    idle() {
      detail.clear();
      const idle = mixer.clipAction(clips.get('Idle_Loop'));
      action.enabled = false;
      idle.reset().play();
      mixer.update(0);
      idle.stop();
      action.enabled = true;
    },
    sample(seconds,elapsed=seconds) {
      detail.clear();
      // Direct sampling also permits inspecting the final pose at exactly duration.
      action.time = seconds;
      if (base) base.time = seconds % base.getClip().duration;
      mixer.update(0);
      orient?.(seconds);
      if (field.allowed) detail.apply(elapsed*2.5/field.period,field.attention);
    },
    dispose() {
      detail.clear();
      mixer.stopAllAction();
      mixer.uncacheRoot(root);
      // The level owns its skin palette. Mesh and material cleanup lives in the stage.
      root.traverse(node => node.skeleton?.dispose());
    },
  };
}

export function motionPanel(aside,part,root,animations,render,options) {
  const resident = part.kind==='resident';
  const panel = document.getElementById('motion-controls').content.firstElementChild.cloneNode(true);
  const find = selector => panel.querySelector(selector);
  const clip = find('[aria-label="Animation clip"]');
  const wind = find('.wind input');
  const toggles = new Map();
  const overlay = document.createElement('input');
  overlay.type = 'checkbox';
  const label = document.createElement('label');
  label.append(overlay,' Overlay on walk');
  label.hidden = true;
  clip.after(label);
  const descriptor = () => part.role?.clips.find(c=>c.name===clip.value);
  const mask = () => overlay.checked ? descriptor()?.overlay : undefined;
  overlay.onchange = () => {
    level.select(clip.value,mask());
    controls.seek(controls.currentTime());
  };
  const attention = {enabled:false,bearing:28,alternate:false};
  const field = {direction:find('.direction'),pulse:-1e8,attention,allowed:false};
  let level = bindLevel(root,animations,resident,field);
  let inspection, contacts;
  const display = (binding,t) => {
    if (!contacts?.draw(t)) binding.sample(t,resident ? undefined : wind.valueAsNumber/100);
  };
  const controls = playbackControls(panel,(t,duration) => {
    field.period = duration;
    display(level,t);
    inspection?.update(t,level.clips.get(clip.value).duration);
  },render);
  if (resident && part.role) {
    contacts = station(panel,options,part.role,controls);
    inspection = review(panel,options.stage.scene,part.role,controls.seek,render);
  }
  function selectClip() {
    // Full-body attacks, falls and traversals keep their authored posture.
    field.allowed = clip.value==='Idle_Loop' || clip.value==='Walk_Loop' || !!descriptor()?.binding;
    find('.attention').hidden = !field.allowed;
    overlay.checked = false;
    label.hidden = !descriptor()?.overlay || !level.clips.has('Walk_Loop');
    contacts?.choose(level,descriptor(),level.clips.get(clip.value).duration);
    level.select(clip.value);
    inspection?.choose(level,clip.value,level.clips.get(clip.value).duration);
    controls.select(level.clips.get(clip.value).duration);
  }
  function showGuides(binding,role) {
    for (const {guide} of binding.groups.get(role)) guide.visible = toggles.get(role).checked;
  }
  if (resident) {
    find('.weather-controls').remove();
    const settings = find('.attention');
    settings.oninput = () => {
      attention.enabled = find('.gesture').checked;
      attention.bearing = find('.bearing').valueAsNumber;
      attention.alternate = find('.alternate').checked;
      settings.querySelector('.knobs').hidden = !attention.enabled;
      settings.querySelector('output').value = attention.bearing+'°';
      if (!controls.playing()) controls.seek(controls.currentTime());
    };
    settings.querySelector('output').value = attention.bearing+'°';
    find('.portrait').onclick = () => {
      const {camera,controls:orbit} = options.stage;
      const head = level.root.getObjectByName('Head');
      if (!head) return;
      head.getWorldPosition(orbit.target);
      orbit.target.y += .10;
      camera.position.copy(orbit.target).add(new THREE.Vector3(.05,.01,.46));
      orbit.update();
      render();
    };
    for (const name of level.clips.keys()) clip.add(new Option(name,name));
    for (const [role,items] of level.groups) {
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'checkbox';
      toggles.set(role,input);
      input.onchange = () => { showGuides(level,role); render(); };
      label.append(input,(role==='hit'?'Hit':'Hurt')+' guides ('+items.length+')');
      find('.guides').append(label);
    }
    selectClip();
    clip.onchange = () => { selectClip(); render(); };
  } else {
    find('h2').textContent = 'Shoreline';
    clip.remove();
    controls.select();
    find('.disturb').onclick = () => {
      const reverse = find('.rate input').checked;
      const t = controls.currentTime();
      field.pulse = reverse ? t-1 : t;
      if (!controls.playing()) controls.seek(t+(reverse?-.3:.3));
    };
    wind.oninput = field.direction.oninput = () => {
      level.sample(controls.currentTime(),wind.valueAsNumber/100);
      render();
    };
  }
  aside.replaceChildren(panel);
  let live;
  if (resident && ['Walk_Loop','Idle_Loop','Sword_Idle'].every(name=>level.clips.has(name))) {
    const open = document.createElement('button');
    open.textContent = 'Live motion';
    open.onclick = () => {
      controls.freeze();
      contacts?.restore();
      level.clear();
      contacts?.visible(false);
      panel.hidden = true;
      inspection?.visible(false);
      live = liveMotion(aside,part,root,animations,options,()=>{
        live.dispose();
        live = undefined;
        options.restoreSummary();
        panel.hidden = false;
        contacts?.visible(true);
        controls.seek(controls.currentTime());
        inspection?.visible(true);
        render();
        open.focus();
      });
    };
    panel.prepend(open);
  }
  return {
    replace(nextRoot,nextAnimations) {
      const next = bindLevel(nextRoot,nextAnimations,resident,field);
      if (resident) {
        for (const [name,action] of level.clips) {
          if (next.clips.get(name)?.duration!==action.duration) throw new Error('Incompatible clip '+name);
        }
        for (const [role,items] of level.groups) {
          if (next.groups.get(role)?.length!==items.length) throw new Error('Missing '+role+' guides');
          showGuides(next,role);
        }
        next.select(clip.value,mask());
        inspection?.choose(next,clip.value,next.clips.get(clip.value).duration);
        inspection?.visible(!live);
      }
      if (descriptor()?.binding) contacts?.attach(next);
      if (!live) display(next,controls.currentTime());
      inspection?.update(controls.currentTime(),next.clips.get(clip.value).duration);
      live?.replace(nextRoot,nextAnimations);
      root = nextRoot;
      animations = nextAnimations;
      level.dispose?.();
      level = next;
    },
    get live() { return Boolean(live); },
    dispose() {
      live?.dispose();
      contacts?.release();
      inspection?.dispose();
      controls.dispose();
      level.dispose?.();
    },
  };
}
