import {Box3, Matrix4, Mesh, Object3D, PropertyBinding, Quaternion, Vector3} from 'three';
import {aim,knee,rotate} from './placement.ts';
import {soles} from './support.ts';

export type Binding = {
  part:string; surface?:string; operation:'push'|'sit'|'stand'|'seated'|'place'; reach:number; marker?:string;
};
export type BoundAction = {
  binding:Binding; markers?:Record<string,number>; durationSeconds:number;
  social?:{doorDistanceMeters?:number;doorPushSeconds?:[number,number];seatPelvis:[number,number,number]; seatHeightMeters:number; seatedSeconds?:number; standSeconds?:number};
};
export type Rest = {pelvisOffset:[number,number,number];secondGrip:[number,number,number]};
export type Fixture = {root:Object3D; surface:Box3; handle?:Object3D};
export type Settings = {shift:number; height:number; blocked:boolean; cancel:boolean; moving:boolean; mirror?:boolean};
const smooth = (t:number) => {const a=Math.min(1,Math.max(0,t));return a*a*(3-2*a);};
const at = (bone:Object3D) => bone.getWorldPosition(new Vector3());
const turn = (bone:Object3D) => bone.getWorldQuaternion(new Quaternion());

export function toolTime(t:number,event:number,cancel:boolean) {
  // The hand withdraws, approaches the same handle, then lifts or leaves it behind.
  const phase = Math.round(t/event*1e6)/1e6;
  const returnTrip = Math.abs(phase-2);
  const fraction = Math.max(0,1-Math.abs(returnTrip-1));
  const active = phase>=1 && (cancel || phase<3);
  const reach = cancel && phase>2 ? Math.min(fraction,.65) : fraction;
  return {source:reach*event, progress:smooth(reach), onTable:active};
}

export function seatWeight(clip:BoundAction,t:number) {
  const seat = clip.social!;
  switch (clip.binding.operation) {
    case 'sit': return smooth(t/seat.seatedSeconds!);
    case 'stand': return smooth((clip.durationSeconds-t)/(clip.durationSeconds-seat.standSeconds!));
    case 'seated': return 1;
    default: throw new Error('Not a seat action');
  }
}

function reach(first:Object3D, middle:Object3D, last:Object3D, target:Vector3, rotation:Quaternion) {
  const joint = knee(at(first),at(middle),at(last),target);
  if (!joint) return false;
  aim(first,middle,joint);
  aim(middle,last,target);
  rotate(last,rotation);
  return true;
}

// Reconstruct the current pose from the source on every seek. No accumulated edits or transfer events.
export function fitting(actor:Object3D, item:string, scale:number, sample:(t:number,elapsed?:number)=>void, idle:()=>void) {
  const bone = (name:string) => actor.getObjectByName(name)!;
  const pelvis = bone('pelvis');
  const tool = item ? bone(PropertyBinding.sanitizeNodeName(item.replace(/^equipment\./,''))) : undefined;
  const parent = tool?.parent;
  tool?.updateMatrix();
  const grip = tool?.matrix.clone();
  const feet = soles(actor);
  const saved = new Map<Object3D,Matrix4>();
  function remember(node:Object3D) {
    node.updateMatrix();
    saved.set(node,node.matrix.clone());
  }
  function restore() {
    for (const [node,pose] of saved) pose.decompose(node.position,node.quaternion,node.scale);
    saved.clear();
    if (parent && tool && tool.parent!==parent) {
      parent.add(tool);
      grip!.decompose(tool.position,tool.quaternion,tool.scale);
    }
  }
  function shiftBody(offset:Vector3) {
    const targets = ['l','r'].map(side=>{
      const foot = bone('foot_'+side);
      const heel = feet.get(side+'.heel')!;
      const goal = at(foot);
      goal.y -= heel.bone.localToWorld(heel.offset.clone()).y;
      return {foot,goal,q:turn(foot),thigh:bone('thigh_'+side),shin:bone('calf_'+side)};
    });
    remember(pelvis);
    pelvis.position.copy(pelvis.parent!.worldToLocal(at(pelvis).add(offset)));
    for (const {foot,goal,q,thigh,shin} of targets) {
      for (const node of [thigh,shin,foot]) remember(node);
      if (!reach(thigh,shin,foot,goal,q)) return false;
    }
    return true;
  }
  function palm() {
    return at(bone('hand_l')).lerp(at(bone('middle_01_l')),.78);
  }
  function push(action:BoundAction,fixture:Fixture,t:number,settings:Settings) {
    const {root,handle}=fixture;
    const {doorDistanceMeters,doorPushSeconds}=action.social!;
    if (!handle || !doorDistanceMeters || !doorPushSeconds) throw new Error('Missing door contact');
    const [start,end]=doorPushSeconds;
    root.rotation.y=Math.PI;
    root.scale.x=settings.mirror ? -1 : 1;
    root.position.set(0,0,0);
    const local=at(handle);
    const x=(settings.mirror ? .1 : .24)*scale+settings.shift;
    root.position.set(x-local.x,0,doorDistanceMeters*scale-local.z);
    const goal=at(handle);
    function reject(reason:string) { restore(); idle(); return 'Unavailable · '+reason; }
    if (settings.blocked) return reject('blocked approach');
    if (Math.abs(settings.shift)>action.binding.reach) return reject('out of reach');
    sample(t,t);
    const weight=smooth(Math.min(t/start,(action.durationSeconds-t)/(action.durationSeconds-end)));
    // Keep the tool in its original socket and reach with the free palm.
    for (const side of ['r','l']) {
      const arm=bone('upperarm_'+side), forearm=bone('lowerarm_'+side), hand=bone('hand_'+side);
      const q=turn(hand);
      const target = side==='l' ? at(hand).add(goal.clone().sub(palm()).multiplyScalar(weight))
        : new Vector3(-.31,1.05,.015).multiplyScalar(scale);
      for (const node of [arm,forearm,hand]) remember(node);
      if (!reach(arm,forearm,hand,target,q)) return reject('wrist reach');
    }
    const error = palm().distanceTo(goal);
    if (weight===1 && error>.002) return reject('palm mismatch');
    return (weight===1?'Holding':'Reaching')+' · '+(error*100).toFixed(1)+' cm to handle';
  }
  function solve(action:BoundAction, fixture:Fixture, t:number, settings:Settings) {
    restore();
    if (action.binding.operation==='push') return push(action,fixture,t,settings);
    const {root,surface} = fixture;
    const {binding,social} = action;
    const event = action.markers?.[binding.marker ?? ''];
    const table = binding.operation==='place';
    const cycle = table ? toolTime(t,event!,settings.cancel) : undefined;
    const phase = cycle?.progress ?? seatWeight(action,t);
    sample(cycle?.source ?? t,t);
    const center = surface.getCenter(new Vector3());
    root.scale.y = settings.height/surface.max.y;
    const x = settings.shift + (settings.moving ? Math.sin(t*3)*.035 : 0);
    const z = table ? .32-surface.min.z : social!.seatPelvis[2]*scale-center.z;
    root.position.set(x-center.x,0,z);
    root.updateMatrixWorld(true);
    function reject(reason:string) { restore(); idle(); return 'Unavailable · '+reason; }
    if (settings.blocked) return reject('blocked approach');
    if (Math.abs(x)>binding.reach) return reject('out of reach');
    if (!table) {
      const expected = social!.seatHeightMeters*scale;
      const offset = new Vector3(x,settings.height-expected,0);
      if (offset.length()>binding.reach) return reject('out of reach');
      if (phase>0 && !shiftBody(offset.multiplyScalar(phase))) return reject('foot reach');
      const contact = settings.height+(social!.seatPelvis[1]-social!.seatHeightMeters)*scale;
      return phase<1 ? 'Aligning · '+Math.round(phase*100)+'%' :
        'Seated · '+(Math.abs(at(pelvis).y-contact)*100).toFixed(1)+' cm pelvis error';
    }
    if (!tool || !parent || !cycle) return reject('missing tool socket');
    const top = root.localToWorld(new Vector3(center.x,surface.max.y,surface.min.z+.17));
    const spine = bone('spine_01');
    const arm = bone('upperarm_r'), elbow = bone('lowerarm_r'), hand = bone('hand_r');
    if (phase>0) {
      if (!shiftBody(new Vector3(0,-.12*phase,0))) return reject('foot reach');
      remember(spine);
      rotate(spine,new Quaternion().setFromAxisAngle(new Vector3(1,0,0),.67*phase).multiply(turn(spine)));
    }
    // Lay the broad face flat, accounting for the fitted socket offset and prop thickness.
    const desired = new Quaternion().setFromAxisAngle(new Vector3(1,0,0),-Math.PI/2)
      .multiply(new Quaternion().setFromAxisAngle(new Vector3(0,0,1),-Math.PI/2));
    const delta = desired.clone().multiply(turn(tool).invert());
    const target = new Matrix4().compose(top,desired,tool.getWorldScale(new Vector3()));
    const local = new Matrix4().copy(tool.matrixWorld).invert();
    tool.updateWorldMatrix(true,true);
    const bounds = new Box3();
    tool.traverse(node=>{
      if (node instanceof Mesh) {
        if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
        const box = node.geometry.boundingBox;
        if (box) bounds.union(box.clone().applyMatrix4(target.clone().multiply(local).multiply(node.matrixWorld)));
      }
    });
    if (bounds.isEmpty()) return reject('missing tool dimensions');
    top.y += settings.height-bounds.min.y;
    target.setPosition(top);
    const wrist = top.clone().add(at(hand).sub(at(tool)).applyQuaternion(delta));
    if (phase>0) {
      const orientation = turn(hand);
      const q = orientation.clone().slerp(delta.multiply(orientation),phase);
      for (const node of [arm,elbow,hand]) remember(node);
      const end = at(hand).lerp(wrist,phase*phase);
      const shoulder = at(arm);
      const length = shoulder.distanceTo(at(elbow))+at(elbow).distanceTo(at(hand));
      if (phase<1) end.sub(shoulder).clampLength(0,length-.001).add(shoulder);
      if (!reach(arm,elbow,hand,end,q)) return reject('wrist reach');
    }
    const error = at(tool).distanceTo(top);
    if (phase===1 && error>.002) return reject('grip mismatch');
    if (cycle.onTable) {
      root.add(tool);
      root.matrixWorld.clone().invert().multiply(target).decompose(tool.position,tool.quaternion,tool.scale);
    }
    return (cycle.onTable?'Table':'Hand')+' owns tool · '+(error*100).toFixed(1)+' cm grip gap';
  }
  // Check both transfers before admitting the sequence. A seek past an impossible
  // placement must not put a tool on a table that the hand never reached.
  let checked: {action:BoundAction; fixture:Fixture; controls:string; error?:string}|undefined;
  function sampleAt(action:BoundAction, fixture:Fixture, t:number, settings:Settings) {
    if (action.binding.operation==='place') {
      const controls = JSON.stringify(settings);
      if (checked?.action!==action || checked.fixture!==fixture || checked.controls!==controls) {
        checked = {action,fixture,controls};
        const event = action.markers![action.binding.marker!]!;
        for (const time of settings.cancel ? [event] : [event,event*3]) {
          const state = solve(action,fixture,time,settings);
          if (state.startsWith('Unavailable')) { checked.error = state; break; }
        }
      }
      if (checked.error) {
        restore();
        idle();
        return checked.error;
      }
    }
    return solve(action,fixture,t,settings);
  }
  // The working grip owns the whole object. Bring the free palm to its
  // handle only after the working arm has placed the tool above the lap.
  function cradle(weight:number,rest:Rest) {
    if (!tool) return false;
    const goal = at(pelvis).add(new Vector3(...rest.pelvisOffset).multiplyScalar(scale));
    const orientation = new Quaternion().setFromAxisAngle(new Vector3(0,0,1),-Math.PI/2);
    const delta = orientation.multiply(turn(tool).invert());
    for (const side of ['r','l']) {
      const arm=bone('upperarm_'+side), forearm=bone('lowerarm_'+side), hand=bone('hand_'+side);
      const q=turn(hand);
      const target = side==='r'
        ? goal.clone().add(at(hand).sub(at(tool)).applyQuaternion(delta))
        : tool.localToWorld(new Vector3(...rest.secondGrip)).sub(at(bone('middle_01_l')).sub(at(hand)).multiplyScalar(.78));
      if (side==='r') q.slerp(delta.clone().multiply(q),weight);
      const end=at(hand).lerp(target,weight);
      for (const node of [arm,forearm,hand]) remember(node);
      if (!reach(arm,forearm,hand,end,q)) return false;
    }
    return true;
  }
  return {sampleAt,restore,cradle};
}
