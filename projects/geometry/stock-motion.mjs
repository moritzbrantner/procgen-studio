import { review, soles } from './motion/support.ts';
import { liveMotion } from './motion/live.ts';
import * as THREE from 'three';
import { playbackControls } from './stock-playback.ts';

// Match the local-space displacement of the Blender growth group in glTF Y-up.
function foliage(root) {
  const time = { value:0 }, wind = { value:.65 };
  root.traverse(node => {
    if (!node.isMesh) return;
    if (!['_bend','_flutter','_gust_phase'].every(key => node.geometry.hasAttribute(key)))
      throw new Error('Missing plant wind inputs');
    node.material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms,{gustTime:time,gustStrength:wind});
      shader.vertexShader = `
        attribute float _bend, _flutter, _gust_phase;
        uniform float gustTime, gustStrength;
      `+shader.vertexShader.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        float phase = _gust_phase*6.28318530718;
        float gust = sin(gustTime*1.73+phase)+.32*sin(gustTime*3.71+phase);
        float flutter = sin(gustTime*8.3+phase)*_flutter;
        transformed.xz += vec2(1.,-.31)*(_bend*.19*gust+.025*flutter)*gustStrength;
      `);
    };
    node.material.needsUpdate = true;
  });
  return {time,wind};
}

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
function bindLevel(root,animations,resident) {
  if (!resident) {
    const {time,wind} = foliage(root);
    return {sample(seconds,strength) { time.value=seconds; wind.value=strength; }};
  }
  const clips = new Map(animations.map(clip => [clip.name,clip]));
  if (!clips.size || animations.some(clip => !(clip.duration>0))) throw new Error('Missing motion clips');
  const mixer = new THREE.AnimationMixer(root);
  let action;
  return {
    clips, groups:guides(root), points:soles(root),
    select(name) {
      action?.stop();
      action = mixer.clipAction(clips.get(name)).reset().play();
    },
    sample(seconds) {
      // Direct sampling also permits inspecting the final pose at exactly duration.
      action.time = seconds;
      mixer.update(0);
    },
    dispose() {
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
  let level = bindLevel(root,animations,resident);
  let inspection;
  const controls = playbackControls(panel,t => {
    level.sample(t,wind.valueAsNumber/100);
    inspection?.update(t,level.clips.get(clip.value).duration);
  },render);
  if (resident && part.role) {
    inspection = review(panel,options.stage.scene,part.role,controls.seek,render);
  }
  function selectClip() {
    level.select(clip.value);
    inspection?.choose(level,clip.value,level.clips.get(clip.value).duration);
    controls.select(level.clips.get(clip.value).duration);
  }
  function showGuides(binding,role) {
    for (const {guide} of binding.groups.get(role)) guide.visible = toggles.get(role).checked;
  }
  if (resident) {
    find('.wind').remove();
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
    wind.oninput = () => {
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
      panel.hidden = true;
      inspection?.visible(false);
      live = liveMotion(aside,part,root,animations,options,()=>{
        live.dispose();
        live = undefined;
        options.restoreSummary();
        panel.hidden = false;
        inspection?.visible(true);
        render();
        open.focus();
      });
    };
    panel.prepend(open);
  }
  return {
    replace(nextRoot,nextAnimations) {
      const next = bindLevel(nextRoot,nextAnimations,resident);
      if (resident) {
        for (const [name,action] of level.clips) {
          if (next.clips.get(name)?.duration!==action.duration) throw new Error('Incompatible clip '+name);
        }
        for (const [role,items] of level.groups) {
          if (next.groups.get(role)?.length!==items.length) throw new Error('Missing '+role+' guides');
          showGuides(next,role);
        }
        next.select(clip.value);
        inspection?.choose(next,clip.value,next.clips.get(clip.value).duration);
        inspection?.visible(!live);
      }
      next.sample(controls.currentTime(),wind.valueAsNumber/100);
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
      inspection?.dispose();
      controls.dispose();
      level.dispose?.();
    },
  };
}
