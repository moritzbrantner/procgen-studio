import * as THREE from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { clips, frame, guardDelay, layers, pose, type Trace } from './trace.ts';

export type Role = {
  body: string;
  height: number;
  attachment?: { item: string; socket: string };
  clips: { name: string; loop: boolean; groundSpeedMetersPerSecond?: number }[];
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
  function sample(trace: Trace, time: number, fade: number) {
    const state = pose(trace,time);
    actor.position.set(state.x,0,state.z);
    actor.rotation.y = state.yaw;
    for (const entry of bank.values()) {
      entry.used = 0;
      for (const action of entry.actions) {
        action.enabled = false;
      }
    }
    for (const part of layers(trace,time,fade)) {
      const entry = bank.get(clips[part.action])!;
      // A quick return to the same clip may still have its previous instance fading out.
      const index = entry.used++;
      const action = entry.actions[index] ??= mixer.clipAction(index ? entry.clip.clone() : entry.clip).play();
      action.enabled = true;
      action.time = entry.loop ? part.age % entry.clip.duration : Math.min(part.age,entry.clip.duration);
      action.setEffectiveWeight(part.weight);
    }
    mixer.update(0);
    return state;
  }
  function position(name: string) {
    const probe = points.get(name);
    return probe && worldPoint(probe);
  }
  function measure(trace: Trace, duration: number, fade: number, name: string) {
    const path: THREE.Vector3[] = [];
    let worst = 0, peak = 0;
    for (let i=0; i<=Math.floor(duration / frame); i++) {
      sample(trace,i*frame,fade);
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
    return {path, worst, peak, guardStep, guardPeak, guardBlendSeconds:guardDelay(trace,duration,fade)};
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
  return {actor, points, sample, position, measure, dispose};
}
