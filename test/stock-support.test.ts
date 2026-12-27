import {expect, test} from 'bun:test';
import {Vector3} from 'three';
import {contains, maximumDrift} from '../projects/geometry/motion/support.ts';

test('contact can cross zero, terminate on a short toe pivot and stay on its own side',()=>{
  const spans = [{point:'l.ball',start:.85,end:.1},{point:'l.toe',start:.1,end:.15}];
  const active = (t:number) => spans.filter(s=>contains(s,t)).map(s=>s.point);
  expect(active(.9)).toEqual(['l.ball']);
  expect(active(0)).toEqual(['l.ball']);
  expect(active(.1)).toEqual(['l.toe']);
  expect(active(.15)).toEqual([]);
  const data = (key:string,time:number) => new Vector3(0,0,(key[0]==='l'?-1:1)*(time<.5?1+time:time));
  expect(maximumDrift(spans,1,1,data)?.distance).toBeCloseTo(0);
  expect(maximumDrift(spans,1,1,(_,t)=>data('r.ball',t))?.distance).toBeGreaterThan(.4);
  expect(maximumDrift([],1,1,data)).toBeUndefined();
  expect(maximumDrift(spans,1,1,()=>undefined)).toBeUndefined();
});
