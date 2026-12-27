import * as THREE from 'three';
import {fittedLayers,gaitLibrary} from './gait.ts';
import {placement} from './placement.ts';
import {deck,surfaces,type Ground} from './surface.ts';
import {travel} from './travel.ts';
import type {Interval} from './support.ts';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { clips, frame, guardDelay, layers, pose, type Trace } from './trace.ts';

export type Role = {
  body: string;
  height: number;
  attachment?: { item: string; socket: string };
  clips: { name: string; loop: boolean; groundSpeedMetersPerSecond?: number; sourceRootSpeedMetersPerSecond?: number; strideMeters?: number; support?: Interval[] }[];
};

export type Probe = { label: string; node: THREE.Object3D; offset: THREE.Vector3 };

export function probes(root: THREE.Object3D, role?: Role) {
  const available = new Map<string, Probe>();
  root.traverse(node => {
    const {role: guide, halfExtents} = node.userData;
    const offset = new THREE.Vector3();
    let label = '';
    if (guide === 'hit') {
      label = 'Guide · blade tip';
      offset.y = halfExtents[1];
    } else if (guide === 'hurt') {
      label = 'Guide · ' + node.name.replace(/^Hurt_?/, '');
    } else if (node.name === THREE.PropertyBinding.sanitizeNodeName(role?.attachment?.socket ?? 'hand_r.weapon')) {
      label = 'Socket · ' + (role?.attachment?.socket ?? 'hand_r.weapon');
    } else if (node instanceof THREE.Bone) {
      label = 'Joint · ' + node.name;
    }
    if (label) {
      available.set(node.name, { label, node, offset });
    }
  });
  return available;
}

export function worldPoint(probe: Probe) {
  return probe.node.localToWorld(probe.offset.clone());
}

// Clone the skeleton, share the checked mesh buffers and textures. Each side has its own mixer.
export function residentRig(source: THREE.Object3D, animations: THREE.AnimationClip[], role?: Role) {
  const body = clone(source);
  body.visible = true;
  body.traverse(node => {
    if (node.parent?.userData.role) {
      node.visible = false;
    }
  });
  const actor = new THREE.Group();
  actor.add(body);
  const mixer = new THREE.AnimationMixer(body);
  const bank = new Map(animations.map(clip => [clip.name, {
    clip, actions: [] as THREE.AnimationAction[], used: 0,
    loop: role?.clips.find(c => c.name === clip.name)?.loop ?? true,
  }]));
  const points = probes(body,role);
  const boots = placement(body,source);
  const available = gaitLibrary(animations,role);
  const durations = new Map(animations.map(a=>[a.name,a.duration]));
  const intervals = new Map<string,Interval[]>();
  for (const clip of role?.clips ?? []) {
    const entry = bank.get(clip.name);
    if (!entry || !available.has(clip.name) || !clip.support?.length) continue;
    const action = mixer.clipAction(entry.clip).play();
    intervals.set(clip.name,clip.support);
    boots.bind(clip.support,t=>{ action.time=t; mixer.update(0); });
    action.stop();
  }
  let fitted = false;
  let ground:Ground = 'Level';
  function fit(enabled:boolean, floor:Ground = 'Level') {
    fitted = enabled && available.has(clips.walk);
    ground = floor;
  }
  function sample(trace: Trace, time: number, fade: number) {
    boots.restore();
    const state = fitted ? travel(trace,time) : pose(trace,time);
    const surface = surfaces[ground];
    const platform = deck(ground,time);
    platform.world(actor.position.set(state.x,surface(state.x,state.z,time)?.height ?? 0,state.z));
    actor.rotation.y = state.yaw+platform.yaw;
    for (const entry of bank.values()) {
      entry.used = 0;
      for (const action of entry.actions) {
        action.enabled = false;
      }
    }
    const entry = fitted ? durations.get('Guard_Enter') ?? 0 : 0;
    const mix = layers(trace,time,fade,Math.max(entry,fade),entry).flatMap(part=>fitted
      ? fittedLayers(trace,time,part,available,durations)
      : [{name:clips[part.action],seconds:part.age,weight:part.weight}]);
    for (const part of mix) {
      const entry = bank.get(part.name)!;
      // A quick return to the same clip may still have its previous instance fading out.
      const index = entry.used++;
      const action = entry.actions[index] ??= mixer.clipAction(index ? entry.clip.clone() : entry.clip).play();
      action.enabled = true;
      action.time = entry.loop ? part.seconds % entry.clip.duration : Math.min(part.seconds,entry.clip.duration);
      action.setEffectiveWeight(part.weight);
    }
    mixer.update(0);
    const planted = mix.find(c=>intervals.has(c.name) && c.weight>.98);
    const contact = fitted && planted && mix.length===1
      ? boots.solve(trace,time,available,intervals.get(planted.name)!,surface,ground)
      : {locked:[],releases:['unmarked']};
    return {...state,x:actor.position.x,z:actor.position.z,yaw:actor.rotation.y,
      support:contact.locked,releases:contact.releases,mix};
  }
  function position(name: string) {
    const probe = points.get(name);
    return probe && worldPoint(probe);
  }
  function measure(trace: Trace, duration: number, fade: number, name: string) {
    const path: THREE.Vector3[] = [];
    const anchors = new Map<string,THREE.Vector3>();
    let peakDrift:number|undefined;
    let markedFrames = 0;
    let worst = 0, peak = 0;
    const contacts: {frame:number;support:string[];releases:string[]}[] = [];
    for (let i=0; i<=Math.floor(duration / frame); i++) {
      const state = sample(trace,i*frame,fade);
      if (fitted && (i===0 || contacts.at(-1)?.support.join()!==state.support.join() ||
          contacts.at(-1)?.releases.join()!==state.releases.join())) {
        contacts.push({frame:i,support:state.support,releases:state.releases});
      }
      if (state.support.length) { markedFrames++; }
      for (const key of anchors.keys()) {
        if (!state.support.includes(key)) { anchors.delete(key); }
      }
      for (const key of state.support) {
        const sample = boots.landmark(key)!;
        deck(ground,i*frame).local(sample);
        const first = anchors.get(key);
        if (first) { peakDrift = Math.max(peakDrift ?? 0,sample.distanceTo(first)); }
        else { anchors.set(key,sample); }
      }
      const point = position(name);
      if (!point) {
        return undefined;
      }
      const distance = i ? point.distanceTo(path[i-1]!) : 0;
      if (distance > peak) {
        worst = i;
        peak = distance;
      }
      path.push(point);
    }
    const guard = trace.changes.find(change => change.action==='guard');
    let guardStep: number | undefined, guardPeak: number | undefined;
    if (guard && guard.at > 0 && guard.at+frame <= duration) {
      // Compare just before the request with one frame into the new action.
      sample(trace,Math.max(0,guard.at-1e-8),fade);
      const before = position(name)!;
      guardPeak = 0;
      for (let i=1; i<=24 && guard.at+i*frame<=duration; i++) {
        sample(trace,guard.at+i*frame,fade);
        const point = position(name)!;
        const step = before.distanceTo(point);
        if (i===1) guardStep = step;
        guardPeak = Math.max(guardPeak,step);
        before.copy(point);
      }
    }
    const entry = fitted ? durations.get('Guard_Enter') ?? 0 : 0;
    return {path, worst, peak, contacts, peakDrift, markedFrames, guardStep, guardPeak, guardBlendSeconds:guardDelay(trace,duration,Math.max(fade,entry))};
  }
  function dispose() {
    actor.removeFromParent();
    mixer.stopAllAction();
    mixer.uncacheRoot(body);
    body.traverse(node => {
      if (node instanceof THREE.SkinnedMesh) {
        node.skeleton.dispose();
      }
    });
  }
  return {actor, points, sample, position, measure, dispose, fit};
}
