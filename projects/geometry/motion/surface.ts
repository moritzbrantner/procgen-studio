import {Vector3} from 'three';
import type {Surface} from './placement.ts';

export const grounds = ['Level','Slope','Steps','Ledge','Moving deck'] as const;
export type Ground = typeof grounds[number];

export function offset(ground: Ground, t:number) {
  return ground==='Moving deck' ? .6*Math.sin(t*1.6) : 0;
}

const up = new Vector3(0,1,0);
export const rise = .15;
const grade = Math.tan(Math.PI/18);
const slope = new Vector3(0,1,-grade).normalize();

// Steering, accepted paths and support anchors all live on the deck.
// Apply the rigid frame once, including when seeking into a planted step.
export function deck(ground: Ground,t:number) {
  const x = offset(ground,t);
  const yaw = ground==='Moving deck' ? .6*Math.sin(t*1.1) : 0;
  return {x,yaw,
    world(point:Vector3) { point.applyAxisAngle(up,yaw); point.x+=x; return point; },
    local(point:Vector3) { point.x-=x; return point.applyAxisAngle(up,-yaw); },
  };
}
export const surfaces:Record<Ground,Surface> = {
  Level: ()=>({height:0,normal:up,id:'floor'}),
  Slope: (_,z)=>({height:z*grade,normal:slope,id:'slope'}),
  Steps: (_,z)=>{
    const step = Math.min(5,Math.max(0,Math.floor(z/.4)));
    return {height:rise*step,normal:up,id:'step'+step};
  },
  Ledge: (_,z)=>z>1.3 ? undefined : {height:0,normal:up,id:'ledge'},
  'Moving deck': ()=>({height:0,normal:up,id:'deck'}),
};
