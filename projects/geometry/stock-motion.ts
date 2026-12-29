import { expression } from './motion/expression.ts';
import { station } from './motion/station.ts';
import { overlayClips, orientBoundary } from './motion/overlay.ts';
import { review, soles } from './motion/support.ts';
import { liveMotion } from './motion/live.ts';
import * as THREE from 'three';
import { playbackControls } from './stock-playback.ts';
import { motionTemplate } from './stock-mechanisms.ts';
import type { WindControls } from './stock-wind.ts';
import type { Moving } from './workshop.ts';

type Guide = { node: THREE.Object3D; guide: THREE.Mesh };
type Field = WindControls & { attention: { enabled: boolean; bearing: number; alternate: boolean }; allowed: boolean; period?: number };
/** The page's stage, files and routes, as both the inspector and live motion need them. */
export type MotionOptions = Parameters<typeof station>[1] & Parameters<typeof liveMotion>[4] & { restoreSummary: () => void };
export type MotionPart = Pick<Extract<Moving, { kind: 'resident' | 'habitat' }>, 'key' | 'kind' | 'role'>;

const plants: typeof import('./stock-wind.ts') | undefined = HAS_HABITAT ? require('./stock-wind.ts') : undefined;

function guides(root: THREE.Object3D) {
  const groups = new Map<string, Guide[]>();
  root.traverse(node => {
    const {role,shape,radius} = node.userData;
    if (!role) return;
    const geometry = shape==='sphere' ? new THREE.SphereGeometry(radius,12,8) : new THREE.BoxGeometry(2,2,2);
    const guide = new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({
      color:role==='hit'?0xff8a49:0xff9ec5,wireframe:true,depthTest:false,transparent:true,opacity:.65,
    }));
    guide.visible = false;
    guide.renderOrder = 5;
    const items = groups.get(role) ?? [];
    groups.set(role,items);
    items.push({node,guide});
  });
  for (const items of groups.values()) {
    for (const {node,guide} of items) node.add(guide);
  }
  return groups;
}

// The controls and clock belong to the selected asset. Only the binding changes with detail.
function bindResident(root: THREE.Object3D,animations: THREE.AnimationClip[],field: Field) {
  const detail = expression(root);
  const clips = new Map(animations.map(clip => [clip.name,clip]));
  if (!clips.size || animations.some(clip => !(clip.duration>0))) throw new Error('Missing motion clips');
  const mixer = new THREE.AnimationMixer(root);
  const named = (name: string) => {
    const clip = clips.get(name);
    if (!clip) throw new Error('Missing motion clip '+name);
    return clip;
  };
  let action: THREE.AnimationAction | undefined, base: THREE.AnimationAction | undefined;
  let orient: ReturnType<typeof orientBoundary> | undefined;
  const overlays = new Map<string, ReturnType<typeof overlayClips>>();
  return {
    root, clips, groups:guides(root), points:soles(root),
    clear:detail.clear,
    duration: (name: string) => named(name).duration,
    select(name: string,mask?: string[]) {
      detail.clear();
      base?.stop();
      base = undefined;
      action?.stop();
      let pose = named(name);
      orient = mask ? orientBoundary(root,pose,mask) : undefined;
      if (mask) {
        const layered = overlays.get(name) ?? overlayClips(named('Walk_Loop'),pose,mask);
        overlays.set(name,layered);
        const [walk,upper] = layered;
        base = mixer.clipAction(walk).reset().play();
        pose = upper;
      }
      action = mixer.clipAction(pose).reset().play();
    },
    idle() {
      detail.clear();
      const idle = mixer.clipAction(named('Idle_Loop'));
      if (action) action.enabled = false;
      idle.reset().play();
      mixer.update(0);
      idle.stop();
      if (action) action.enabled = true;
    },
    sample(seconds: number,elapsed=seconds) {
      detail.clear();
      // Direct sampling also permits inspecting the final pose at exactly duration.
      if (action) action.time = seconds;
      if (base) base.time = seconds % base.getClip().duration;
      mixer.update(0);
      orient?.(seconds);
      if (field.allowed && field.period) detail.apply(elapsed*2.5/field.period,field.attention);
    },
    dispose() {
      detail.clear();
      mixer.stopAllAction();
      mixer.uncacheRoot(root);
      // The level owns its skin palette. Mesh and material cleanup lives in the stage.
      root.traverse(node => { if (node instanceof THREE.SkinnedMesh) node.skeleton.dispose(); });
    },
  };
}
type ResidentLevel = ReturnType<typeof bindResident>;

function bindPlant(root: THREE.Object3D,field: Field) {
  if (!plants) throw new Error('No bundled vegetation');
  return plants.foliage(root,field);
}

/** What the Workshop page needs of the panel, whichever model it controls. */
export type MotionPanel = {
  replace(root: THREE.Object3D, animations: THREE.AnimationClip[]): void;
  readonly live: boolean;
  dispose(): void;
};
export function motionPanel(aside: HTMLElement, part: MotionPart, root: THREE.Object3D, animations: THREE.AnimationClip[],
  render: () => void, options: MotionOptions): MotionPanel {
  const panel = motionTemplate();
  const find = <Kind extends HTMLElement = HTMLElement>(selector: string): Kind => {
    const element = panel.querySelector<Kind>(selector);
    if (!element) throw new Error('The motion controls have no '+selector);
    return element;
  };
  const field: Field = {direction:find<HTMLInputElement>('.direction'),pulse:-1e8,attention:{enabled:false,bearing:28,alternate:false},allowed:false};
  const open = part.kind==='resident' ? residentPanel : plantPanel;
  return open({ aside, part, root, animations, render, options, panel, find, field });
}
type PanelContext = {
  aside: HTMLElement; part: MotionPart; root: THREE.Object3D; animations: THREE.AnimationClip[]; render: () => void; options: MotionOptions;
  panel: HTMLElement; find: <Kind extends HTMLElement = HTMLElement>(selector: string) => Kind; field: Field;
};

function plantPanel({ aside, root, render, panel, find, field }: PanelContext): MotionPanel {
  const wind = find<HTMLInputElement>('.wind input');
  let level = bindPlant(root,field);
  const controls = playbackControls(panel,t => level.sample(t,wind.valueAsNumber/100),render);
  find('h2').textContent = 'Shoreline';
  find('[aria-label="Animation clip"]').remove();
  controls.select();
  find('.disturb').onclick = () => {
    const reverse = find<HTMLInputElement>('.rate input').checked;
    const t = controls.currentTime();
    field.pulse = reverse ? t-1 : t;
    if (!controls.playing()) controls.seek(t+(reverse?-.3:.3));
  };
  wind.oninput = field.direction.oninput = () => {
    level.sample(controls.currentTime(),wind.valueAsNumber/100);
    render();
  };
  aside.replaceChildren(panel);
  return {
    replace(nextRoot) {
      const next = bindPlant(nextRoot,field);
      next.sample(controls.currentTime(),wind.valueAsNumber/100);
      level.dispose();
      level = next;
    },
    live: false,
    dispose() {
      controls.dispose();
      level.dispose();
    },
  };
}

function residentPanel({ aside, part, root, animations, render, options, panel, find, field }: PanelContext): MotionPanel {
  const { attention } = field;
  const clip = find<HTMLSelectElement>('[aria-label="Animation clip"]');
  const toggles = new Map<string, HTMLInputElement>();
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
  let level = bindResident(root,animations,field);
  let inspection: ReturnType<typeof review> | undefined, contacts: ReturnType<typeof station> | undefined;
  const display = (binding: ResidentLevel,t: number) => {
    if (!contacts?.draw(t)) binding.sample(t);
  };
  const controls = playbackControls(panel,(t,duration) => {
    if (duration !== undefined) field.period = duration;
    display(level,t);
    inspection?.update(t,level.duration(clip.value));
  },render);
  if (part.role) {
    contacts = station(panel,options,part.role,controls);
    inspection = review(panel,options.stage.scene,part.role,controls.seek,render);
  }
  function selectClip() {
    const chosen = descriptor(), duration = level.duration(clip.value);
    // Full-body attacks, falls and traversals keep their authored posture.
    field.allowed = clip.value==='Idle_Loop' || clip.value==='Walk_Loop' || !!chosen?.binding;
    find('.attention').hidden = !field.allowed;
    overlay.checked = false;
    label.hidden = !chosen?.overlay || !level.clips.has('Walk_Loop');
    contacts?.choose(level,chosen,duration);
    level.select(clip.value);
    inspection?.choose(level,clip.value,duration);
    controls.select(duration);
  }
  function showGuides(binding: ResidentLevel,role: string) {
    for (const {guide} of binding.groups.get(role) ?? []) guide.visible = toggles.get(role)?.checked ?? false;
  }
  find('.weather-controls').remove();
  const settings = find('.attention');
  const bearing = find<HTMLOutputElement>('.attention output');
  settings.oninput = () => {
    attention.enabled = find<HTMLInputElement>('.gesture').checked;
    attention.bearing = find<HTMLInputElement>('.bearing').valueAsNumber;
    attention.alternate = find<HTMLInputElement>('.alternate').checked;
    find('.attention .knobs').hidden = !attention.enabled;
    bearing.value = attention.bearing+'°';
    if (!controls.playing()) controls.seek(controls.currentTime());
  };
  bearing.value = attention.bearing+'°';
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
  aside.replaceChildren(panel);
  let live: ReturnType<typeof liveMotion> | undefined;
  if (['Walk_Loop','Idle_Loop','Sword_Idle'].every(name=>level.clips.has(name))) {
    const open = document.createElement('button');
    open.textContent = 'Live motion';
    open.onclick = () => {
      controls.freeze();
      contacts?.restore();
      level.clear();
      contacts?.visible(false);
      panel.hidden = true;
      inspection?.visible(false);
      live = liveMotion(aside,part.role ? {key:part.key,role:part.role} : {key:part.key},root,animations,options,()=>{
        live?.dispose();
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
      const next = bindResident(nextRoot,nextAnimations,field);
      for (const [name,action] of level.clips) {
        if (next.clips.get(name)?.duration!==action.duration) throw new Error('Incompatible clip '+name);
      }
      for (const [role,items] of level.groups) {
        if (next.groups.get(role)?.length!==items.length) throw new Error('Missing '+role+' guides');
        showGuides(next,role);
      }
      next.select(clip.value,mask());
      inspection?.choose(next,clip.value,next.duration(clip.value));
      inspection?.visible(!live);
      if (descriptor()?.binding) contacts?.attach(next);
      if (!live) display(next,controls.currentTime());
      inspection?.update(controls.currentTime(),next.duration(clip.value));
      live?.replace(nextRoot,nextAnimations);
      root = nextRoot;
      animations = nextAnimations;
      level.dispose();
      level = next;
    },
    get live() { return Boolean(live); },
    dispose() {
      live?.dispose();
      contacts?.release();
      inspection?.dispose();
      controls.dispose();
      level.dispose();
    },
  };
}
