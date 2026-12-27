import {Vector3} from 'three';
import type {Surface} from './placement.ts';

export const grounds = ['Level','Slope','Steps','Ledge','Moving deck'] as const;
export type Ground = typeof grounds[number];

export function offset(ground: Ground, t:number) {
  return ground==='Moving deck' ? .6*Math.sin(t*1.6) : 0;
}

const up = new Vector3(0,1,0);
const slope = new Vector3(0,1,-.15).normalize();
export const surfaces:Record<Ground,Surface> = {
  Level: ()=>({height:0,normal:up,id:'floor'}),
  Slope: (_,z)=>({height:z*.15,normal:slope,id:'slope'}),
  Steps: (_,z)=>{
    const step = Math.min(5,Math.max(0,Math.floor(z/.4)));
    return {height:.12*step,normal:up,id:'step'+step};
  },
  Ledge: (_,z)=>z>1.3 ? undefined : {height:0,normal:up,id:'ledge'},
  'Moving deck': ()=>({height:0,normal:up,id:'deck'}),
};
