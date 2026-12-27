import {offset,type Ground} from './surface.ts';
import {Object3D, Quaternion, Vector3} from 'three';
import {contains, soles, type Interval} from './support.ts';
import {cycles, travel, type Gait} from './travel.ts';
import type {Trace} from './trace.ts';

const up = new Vector3(0,1,0);
const forward = new Vector3(0,0,1);
type Contact = {height:number; normal:Vector3; id:string};
export type Surface = (x:number,z:number,t:number)=>Contact | undefined;
const flat: Surface = ()=>({height:0,normal:up,id:'floor'});

export function knee(hip:Vector3, bend:Vector3, foot:Vector3, target:Vector3) {
  const upper = hip.distanceTo(bend), lower = bend.distanceTo(foot);
  const reach = target.distanceTo(hip);
  if (reach>=upper+lower || reach<=Math.abs(upper-lower)) {
    return undefined;
  }
  const line = target.clone().sub(hip).normalize();
  const pole = bend.clone().sub(hip);
  pole.addScaledVector(line,-pole.dot(line));
  if (pole.lengthSq()<1e-10) { return undefined; }
  const along = (upper*upper-lower*lower+reach*reach)/(2*reach);
  return hip.clone().addScaledVector(line,along)
    .addScaledVector(pole.normalize(),Math.sqrt(Math.max(0,upper*upper-along*along)));
}

export function rotate(bone:Object3D, world:Quaternion) {
  const parent = bone.parent!.getWorldQuaternion(new Quaternion());
  bone.quaternion.copy(parent.invert().multiply(world));
}
export function aim(bone:Object3D, child:Object3D, destination:Vector3) {
  const origin = bone.getWorldPosition(new Vector3());
  const a = child.getWorldPosition(new Vector3()).sub(origin).normalize();
  const b = destination.clone().sub(origin).normalize();
  const change = new Quaternion().setFromUnitVectors(a,b);
  rotate(bone,change.multiply(bone.getWorldQuaternion(new Quaternion())));
}

export function foothold(surface:Surface, heel:Vector3, toe:Vector3, t:number) {
  const a = surface(heel.x,heel.z,t), b = surface(toe.x,toe.z,t);
  if (!a || !b || a.id!==b.id || Math.abs(a.height-b.height)>.13) { return undefined; }
  const normal = a.normal.clone().add(b.normal).normalize();
  if (normal.y<.7) { return undefined; }
  return {height:a.height,normal,id:a.id};
}

export function placement(body:Object3D,source:Object3D) {
  const landmarks = new Map(soles(source));
  for (const [key,point] of landmarks) {
    const bone = body.getObjectByName(point.bone.name);
    if (bone) { landmarks.set(key,{bone,offset:point.offset}); }
  }
  const pelvis = body.getObjectByName('pelvis');
  const originals = new Map<Object3D, {rotation:Quaternion; position:Vector3}>();
  function remember(bone:Object3D) {
    originals.set(bone,{rotation:bone.quaternion.clone(),position:bone.position.clone()});
  }
  function restore() {
    for (const [bone,saved] of originals) {
      bone.quaternion.copy(saved.rotation);
      bone.position.copy(saved.position);
    }
    originals.clear();
  }
  function landmark(name:string) {
    const point = landmarks.get(name);
    return point?.bone.localToWorld(point.offset.clone());
  }
  function solve(trace:Trace,time:number,gaits:Map<string,Gait>,spans:Interval[],surface:Surface=flat,ground:Ground='Level') {
    const gait = gaits.get('Walk_Loop')!;
    const cycle = cycles(trace,time,gaits);
    const seconds = cycle%1*gait.duration;
    const state = travel(trace,time);
    const legs = [];
    let drop = 0;
    const releases:string[] = [];
    for (const side of ['l','r']) {
      const foot = body.getObjectByName('foot_'+side);
      const shin = foot?.parent, thigh = shin?.parent;
      const heel = landmark(side+'.heel'), toe = landmark(side+'.toe');
      if (!foot || !shin || !thigh || !heel || !toe || !pelvis) { continue; }
      const floor = foothold(surface,heel,toe,time);
      const active = spans.filter(s=>s.point.startsWith(side+'.') && contains(s,seconds));
      const span = active.find(s=>s.point.endsWith('.ball')) ?? active[0];
      if (!span || !floor) {
        releases.push(side+(span ? ' lost surface' : ' lift'));
        continue;
      }
      const point = landmark(span.point);
      if (!point) { continue; }
      const age = (seconds-span.start+gait.duration)%gait.duration;
      const remain = (span.end-seconds+gait.duration)%gait.duration;
      const weight = Math.min(1,age*18,remain*18);
      const footAt = foot.getWorldPosition(new Vector3());
      const target = footAt.clone();
      const contact = surface(point.x,point.z,time);
      if (!contact) { continue; }
      const pointAfterTilt = point.clone().sub(footAt).applyQuaternion(new Quaternion().setFromUnitVectors(up,floor.normal)).add(footAt);
      target.y += weight*(contact.height-point.y) + point.y-pointAfterTilt.y;
      // Resolve the anchor from the beginning of this exact support on every seek.
      const distance = age/gait.duration*gait.stride;
      const start = time-distance/state.cue.speed;
      if (start>=state.cue.at && Math.abs(state.error)<.05) {
        const first = travel(trace,start);
        const here = forward.clone().applyAxisAngle(up,state.yaw);
        const actual = (state.x-first.x)*here.x+(state.z-first.z)*here.z;
        if (Math.abs(actual-distance)<.002) {
          const anchor = startPoints.get(span);
          if (anchor) {
            const desired = anchor.clone().applyAxisAngle(up,first.yaw).add(new Vector3(first.x+offset(ground,time),0,first.z));
            const delta = desired.sub(pointAfterTilt);
            delta.y = 0;
            if (delta.length()<.22) { target.addScaledVector(delta,weight); }
          }
        }
      }
      const hip = thigh.getWorldPosition(new Vector3()), bend = shin.getWorldPosition(new Vector3());
      const length = hip.distanceTo(bend)+bend.distanceTo(footAt);
      drop = Math.max(drop, hip.distanceTo(target)-length+.003);
      const orientation = new Quaternion().setFromUnitVectors(up,floor.normal).multiply(foot.getWorldQuaternion(new Quaternion()));
      legs.push({foot,shin,thigh,target,orientation,side,point:span.point});
    }
    if (pelvis && drop>0 && drop<.12) {
      remember(pelvis);
      const world = pelvis.getWorldPosition(new Vector3());
      world.y -= drop;
      pelvis.position.copy(pelvis.parent!.worldToLocal(world));
    }
    const locked = [];
    for (const {foot,shin,thigh,target,orientation,point} of legs) {
      const joint = knee(thigh.getWorldPosition(new Vector3()),shin.getWorldPosition(new Vector3()),
        foot.getWorldPosition(new Vector3()),target);
      if (!joint) {
        releases.push(point+' unreachable');
        continue;
      }
      for (const bone of [thigh,shin,foot]) { remember(bone); }
      aim(thigh,shin,joint);
      aim(shin,foot,target);
      rotate(foot,orientation);
      locked.push(point);
    }
    return {locked,releases};
  }
  const startPoints = new Map<Interval,Vector3>();
  function bind(spans:Interval[],sample:(t:number)=>void) {
    for (const span of spans) {
      sample(span.start);
      const point = landmark(span.point);
      if (point) { startPoints.set(span,point); }
    }
  }
  return {bind,restore,solve,landmark};
}
