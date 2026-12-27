import {AnimationClip, AnimationMixer, Object3D, PropertyBinding, Quaternion} from 'three';

// Each property has exactly one owner. A masked action never drives the lower body.
export function overlayClips(walk: AnimationClip, pose: AnimationClip, names: string[]) {
  const mask = new Set(names.map(name=>PropertyBinding.sanitizeNodeName(name)));
  const owns = (track:string) => mask.has(PropertyBinding.parseTrackName(track).nodeName);
  const lower = walk.tracks.filter(t=>!owns(t.name));
  const upper = pose.tracks.filter(t=>owns(t.name));
  const found = new Set(upper.map(t=>PropertyBinding.parseTrackName(t.name).nodeName));
  if (!lower.length || !mask.size || mask.size!==names.length || found.size!==mask.size) {
    throw new Error('Unbound overlay on '+pose.name);
  }
  return [new AnimationClip(walk.name,walk.duration,lower), new AnimationClip(pose.name,pose.duration,upper)] as const;
}

// Sample just the reference chain. The walking hips drive translation while the
// guard keeps its authored orientation, including on repeated seeks.
export function orientBoundary(actor:Object3D, pose:AnimationClip, mask:string[]) {
  const joint = actor.getObjectByName('spine_02');
  if (!joint || !mask.includes(joint.name)) return;
  const chain:Object3D[] = [];
  for (let node:Object3D|null=joint; node && node!==actor; node=node.parent) chain.unshift(node);
  const reference = new Object3D();
  let end = reference;
  for (const original of chain) {
    const next = new Object3D();
    next.name = original.name;
    next.quaternion.copy(original.quaternion);
    end.add(next);
    end = next;
  }
  const tracks = pose.tracks.filter(t=>{
    const {nodeName,propertyName} = PropertyBinding.parseTrackName(t.name);
    return propertyName==='quaternion' && chain.some(node=>node.name===nodeName);
  });
  const mixer = new AnimationMixer(reference);
  const action = mixer.clipAction(new AnimationClip(pose.name,pose.duration,tracks)).play();
  const local = new Quaternion(), world = new Quaternion();
  return (seconds:number)=>{
    action.time = seconds;
    mixer.update(0);
    joint.parent!.getWorldQuaternion(local).invert();
    actor.getWorldQuaternion(world);
    joint.quaternion.copy(local).multiply(world).multiply(end.getWorldQuaternion(local));
  };
}
