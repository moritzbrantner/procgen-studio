import {Mesh,Object3D,Quaternion,Vector3} from 'three';
import {rotate} from './placement.ts';

export type Attention = {enabled:boolean; bearing:number; alternate:boolean};
const up = new Vector3(0,1,0);
const right = new Vector3(1,0,0);
const radians = Math.PI/180;

export function glance(t:number,bearing:number,alternate:boolean) {
  // A target behind the shoulder needs a body turn. Ease out instead of
  // snapping from the right limit to the left as the target crosses behind.
  const forward = Math.max(0,Math.min(1,(135-Math.abs(bearing))/60));
  const yaw = Math.max(-48,Math.min(48,bearing))*forward;
  const phase = (t+.18)%2.5;
  const cycle = 2*Math.PI*t/2.5;
  const blink = Math.min(1,Math.max(0,Math.min((phase-.91)/.07,(1.13-phase)/.12)));
  return {yaw:yaw*radians*(alternate?Math.sin(cycle):1),blink,
    brow:.22+.35*Math.max(0,Math.sin(cycle)),breath:Math.sin(cycle)*.013};
}

// The mixer may skip a constant channel when seeking the same timestamp.
// Restore the exact input before every sample and before another player takes over.
export function expression(root:Object3D) {
  const part = (name:string)=>root.getObjectByName(name);
  const head = part('Head'), neck = part('neck_01'), spine = part('spine_03');
  const fingers = ['index','middle','ring','pinky'].map(name=>part(name+'_02_l'));
  const poses = new Map<Object3D,Quaternion>();
  const channels:{name:string; weights:number[]; index:number}[] = [];
  root.traverse(node=>{
    if (!(node instanceof Mesh) || !node.morphTargetInfluences) return;
    for (const [name,index] of Object.entries(node.morphTargetDictionary??{})) {
      if (name==='Blink'||name==='BrowRaise') channels.push({name,index,weights:node.morphTargetInfluences});
    }
  });
  function clear() {
    for (const [node,rotation] of poses) node.quaternion.copy(rotation);
    poses.clear();
    for (const channel of channels) channel.weights[channel.index]=0;
  }
  function apply(t:number,settings:Attention) {
    if (!settings.enabled || !head || !neck) return;
    const {yaw,blink,brow,breath}=glance(t,settings.bearing,settings.alternate);
    function offset(node:Object3D,axis:Vector3,angle:number) {
      if (angle===0) return;
      poses.set(node,node.quaternion.clone());
      const delta = new Quaternion().setFromAxisAngle(axis,angle);
      rotate(node,delta.multiply(node.getWorldQuaternion(new Quaternion())));
    }
    if (spine) offset(spine,right,breath);
    offset(neck,up,yaw*.32);
    offset(head,up,yaw*.68);
    // Keep the tool side untouched. The free fingers curl towards the palm.
    for (const [i,finger] of fingers.entries()) {
      if (!finger || !finger.children.length || !finger.parent) continue;
      const at = (bone:Object3D)=>bone.getWorldPosition(new Vector3());
      const origin=at(finger);
      const axis=at(finger.children[0]!).sub(origin).cross(at(finger.parent).sub(origin));
      if (axis.lengthSq()>1e-12) offset(finger,axis.normalize(),.055+.045*Math.sin(t*2*Math.PI/2.5+i*.4));
    }
    for (const {name,index,weights} of channels) weights[index]=name==='Blink'?blink:brow;
  }
  return {apply,clear};
}
