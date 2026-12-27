import {Vector3} from 'three';

export type Gear = {teeth:number; diameter:number};
type Base = {period:number;phase:number;axis:number[];pivot:number[]};
export type Drive = Base & {crank:number;rod:number;valveLimit:number;slide:number[];pitch:number};
export type Hinge = Base & {limit:number;handle:number[];scale:number[];lift:number};
const vector = (v:number[])=>new Vector3().fromArray(v);
const tau = 2*Math.PI;
function angle(rig:Base,t:number) {
  if (!(rig.period>0) || !Number.isFinite(t+rig.phase) || Math.abs(vector(rig.axis).length()-1)>1e-6) {
    throw new Error('Invalid machine driver');
  }
  return t*tau/rig.period+rig.phase;
}

export function drive(rig:Drive,driver:number,follower:number,t:number) {
  if (![driver,follower].every(n=>Number.isSafeInteger(n) && n>=4) || !(rig.pitch>0) ||
      !(rig.rod>rig.crank && rig.crank>0) || !(rig.valveLimit>=0)) throw new Error('Invalid drive geometry');
  const a = angle(rig,t);
  const x = vector(rig.slide), axis = vector(rig.axis);
  if (Math.abs(x.dot(axis))>1e-6 || Math.abs(x.length()-1)>1e-6) throw new Error('Invalid slider axis');
  const origin = vector(rig.pivot);
  const pin = x.clone().applyAxisAngle(axis,a).multiplyScalar(rig.crank).add(origin);
  const extension = rig.crank*Math.cos(a)+Math.sqrt(rig.rod**2-(rig.crank*Math.sin(a))**2);
  return {
    pin, head:origin.clone().addScaledVector(x,extension), extension,
    center:origin.clone().addScaledVector(x,-rig.pitch*(driver+follower)/2),
    driver:a-Math.PI/2, follower:Math.PI/2+Math.PI/follower-a*driver/follower,
    valve:rig.valveLimit*Math.sin(a),
  };
}

export function hinge(rig:Hinge,t:number,mirror:boolean) {
  const turn = rig.limit*(1-Math.cos(angle(rig,t)))/2;
  const pivot = vector(rig.pivot);
  const handle = vector(rig.handle).multiply(vector(rig.scale));
  handle.y += rig.lift;
  handle.sub(pivot).applyAxisAngle(vector(rig.axis),turn).add(pivot);
  if (mirror) handle.x *= -1;
  return {turn,handle};
}

// The decorative cogs have rectangular teeth of differing widths and depths.
// Keep the original rim, hub, UVs and vertex count. Give the teeth a common
// clearance and radial depth when mounting a pair on a shared pitch.
export function tooth(x:number,z:number,gear:Gear,pitch:number) {
  const {diameter:d,teeth:n} = gear;
  const step = tau/n;
  const a = Math.round(Math.atan2(x,-z)/step)*step;
  const sin = Math.sin(a), cos = Math.cos(a);
  const r = (x*sin-z*cos)/d;
  const w = (x*cos+z*sin)/d;
  if (Math.abs(Math.abs(w)-.305*Math.PI/n)>1e-4 ||
      Math.min(Math.abs(r-.464),Math.abs(r-.576))>1e-4) return;
  const length = (.5*pitch*n-.034+(r>.5?.06:-.025));
  const width = Math.sign(w)*.18*Math.PI*pitch;
  return [sin*length+cos*width,-cos*length+sin*width] as const;
}
