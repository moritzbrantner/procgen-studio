import {deck,type Ground} from './surface.ts';
import {Object3D, Quaternion, Vector3} from 'three';
import {contains, soles, type Interval} from './support.ts';
import {chooseGait,cycles, travel, type Gait} from './travel.ts';
import type {Trace} from './trace.ts';

const up = new Vector3(0,1,0);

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
    const state = travel(trace,time);
    if (!state.walking || Math.abs(state.error)>.05) return {locked:[],releases:['turn or stop']};
    const gait = chooseGait(state,gaits);
    const cycle = cycles(trace,time,gaits);
    const seconds = cycle%1*gait.duration;
    const legs = [];
    let drop = 0;
    const releases:string[] = [];
    for (const side of ['l','r']) {
      const foot = body.getObjectByName('foot_'+side);
      const shin = foot?.parent, thigh = shin?.parent;
      const heel = landmark(side+'.heel'), toe = landmark(side+'.toe');
      if (!foot || !shin || !thigh || !heel || !toe || !pelvis) { continue; }
      const floor = foothold(surface,heel,toe,time);
      const candidates = spans.filter(s=>s.point.startsWith(side+'.'));
      const active = candidates.filter(s=>contains(s,seconds));
      const current = active.find(s=>s.point.endsWith('.ball')) ?? active[0];
      // Blend during flight. Moving the anchor during the marked interval
      // produces visible skating, particularly on the shorter sprint steps.
      const window = Math.min(.07,gait.duration*.1);
      const gap = (a:number,b:number)=>(a-b+gait.duration)%gait.duration;
      const nearby = candidates.flatMap(span=>[
        {span,gap:gap(span.start,seconds),before:true},
        {span,gap:gap(seconds,span.end),before:false},
      ]).filter(t=>t.gap<window).sort((a,b)=>a.gap-b.gap)[0];
      const span = current ?? nearby?.span;
      if (!span || !floor) {
        releases.push(side+(span ? ' lost surface' : ' lift'));
        continue;
      }
      const point = landmark(span.point);
      if (!point) { continue; }
      const age = !current && nearby?.before ? -nearby.gap : gap(seconds,span.start);
      const weight = current ? 1 : 1-nearby!.gap/window;
      const footAt = foot.getWorldPosition(new Vector3());
      const target = footAt.clone();
      const tilt = new Quaternion().setFromUnitVectors(up,floor.normal);
      const ball = body.getObjectByName('ball_'+side);
      let roll:Quaternion|undefined;
      if (span.point.endsWith('.ball') && ball) {
        // Rotate the forefoot around its joint. The sole marker lies below
        // this pivot, so include its displacement in the ankle solve.
        const pivot = ball.getWorldPosition(new Vector3());
        const from = toe.clone().sub(point).normalize();
        const normal = floor.normal.clone().applyQuaternion(tilt.clone().invert());
        const flat = from.clone().projectOnPlane(normal);
        if (flat.lengthSq()>1e-8) {
          const correction = new Quaternion().setFromUnitVectors(from,flat.normalize());
          const angle = correction.angleTo(new Quaternion());
          if (angle>1e-6) {
            roll = new Quaternion().slerp(correction,weight*Math.min(1,.35/angle));
            point.sub(pivot).applyQuaternion(roll).add(pivot);
          }
        }
      }
      const pointAfterTilt = point.clone().sub(footAt).applyQuaternion(tilt).add(footAt);
      // Reconstruct the start of this support directly from accepted distance.
      // Never reuse an anchor across a turn, support boundary or teleport.
      const distance = age/gait.duration*gait.stride;
      const start = time-distance/state.cue.speed;
      const anchor = startPoints.get(span);
      if (!anchor || start<state.cue.at-1e-7) {
        releases.push(side+' new path');
        continue;
      }
      const first = travel(trace,Math.max(start,state.cue.at));
      const local = anchor.clone().applyAxisAngle(up,first.yaw).add(new Vector3(first.x,0,first.z));
      const desired = deck(ground,time).world(local);
      const contact = surface(desired.x,desired.z,time);
      if (!contact || contact.id!==floor.id) {
        releases.push(side+' lost surface');
        continue;
      }
      desired.y = contact.height;
      const hip = thigh.getWorldPosition(new Vector3()), bend = shin.getWorldPosition(new Vector3());
      const length = hip.distanceTo(bend)+bend.distanceTo(footAt);
      const delta = desired.sub(pointAfterTilt);
      if (Math.hypot(delta.x,delta.z)>length*.25 || Math.abs(first.error)>.05) {
        releases.push(side+' stride limit');
        continue;
      }
      target.addScaledVector(delta,weight);
      const reach = (length-.003)**2-(hip.x-target.x)**2-(hip.z-target.z)**2;
      if (reach<=0 || hip.y-target.y-Math.sqrt(reach)>.12) {
        releases.push(side+' unreachable');
        continue;
      }
      drop = Math.max(drop, hip.y-target.y-Math.sqrt(reach));
      const orientation = tilt.multiply(foot.getWorldQuaternion(new Quaternion()));
      legs.push({foot,shin,thigh,target,orientation,roll,ball,point:current?.point});
    }
    if (pelvis && drop>0 && drop<=.12) {
      remember(pelvis);
      const world = pelvis.getWorldPosition(new Vector3());
      world.y -= drop;
      pelvis.position.copy(pelvis.parent!.worldToLocal(world));
    }
    const locked = [];
    for (const {foot,shin,thigh,target,orientation,roll,ball,point} of legs) {
      const joint = knee(thigh.getWorldPosition(new Vector3()),shin.getWorldPosition(new Vector3()),
        foot.getWorldPosition(new Vector3()),target);
      if (!joint) {
        releases.push((point ?? foot.name)+' unreachable');
        continue;
      }
      for (const bone of [thigh,shin,foot]) { remember(bone); }
      if (roll && ball) {
        remember(ball);
        rotate(ball,roll.multiply(ball.getWorldQuaternion(new Quaternion())));
      }
      aim(thigh,shin,joint);
      aim(shin,foot,target);
      rotate(foot,orientation);
      if (point) locked.push(point);
      else releases.push(foot.name+' lift');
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
