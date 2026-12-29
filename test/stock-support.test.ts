import {expect, test} from 'bun:test';
import {Vector3} from 'three';
import {contains, maximumDrift} from '../projects/geometry/motion/support.ts';
import type {Assembly,Box} from '../projects/geometry/workshop.ts';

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

import {AnimationClip, Object3D, Quaternion, QuaternionKeyframeTrack} from 'three';
import {orientBoundary,overlayClips} from '../projects/geometry/motion/overlay.ts';
import {seatWeight,toolTime,type BoundAction} from '../projects/geometry/motion/contact.ts';
import {contactSurface} from '../projects/geometry/motion/fixture.ts';

test('place and pickup have a single owner on both sides of each transfer, also on seeks',()=>{
  const at = (t:number,cancel=false) => toolTime(t,.7,cancel);
  expect([0,.69,Math.fround(.7),1.4,2.09,2.1,2.8].map(t=>at(t).onTable))
    .toEqual([false,false,true,true,true,false,false]);
  expect(at(2.1,true).progress).toBeLessThan(1);
  expect(at(2.8,true).onTable).toBe(true);
  expect(at(.7).source).toBe(at(2.1).source);
  expect(at(.7).progress).toBe(1);
  expect(at(.3).source).toBeCloseTo(at(2.5).source);
});

test('chair reaches support at the mark and releases after the stand mark',()=>{
  const action:BoundAction = {durationSeconds:1,binding:{operation:'sit',part:'chair',reach:.1},
    social:{seatHeightMeters:.45,seatPelvis:[0,.51,0],seatedSeconds:.7,standSeconds:.2}};
  expect(seatWeight(action,0)).toBe(0);
  expect(seatWeight(action,.7)).toBe(1);
  action.binding.operation='stand';
  expect(seatWeight(action,.2)).toBe(1);
  expect(seatWeight(action,1)).toBe(0);
  const seat: Box = {id:'seat',min:[-.1,.4,-.1],max:[.1,.45,.1]};
  const parts = [{key:'chair',contacts:[{role:'collision',boxes:[seat]}]}] as unknown as Assembly[];
  expect(contactSurface(parts,'chair','seat').box).toBe(seat);
  expect(()=>contactSurface(parts,'chair','back')).toThrow('Missing contact');
});

test('guard keeps its authored orientation under moving hips and owns only masked tracks',()=>{
  const actor = new Object3D(), hips = new Object3D(), spine = new Object3D();
  hips.name = 'hips'; spine.name = 'spine_02';
  actor.add(hips); hips.add(spine);
  const clip = new AnimationClip('guard',1,[hips,spine].map(node=>
    new QuaternionKeyframeTrack(node.name+'.quaternion',[0,1],[0,0,0,1,0,0,0,1])));
  const [walk,pose] = overlayClips(clip,clip,[spine.name]);
  expect(walk.tracks.map(t=>t.name)).toEqual(['hips.quaternion']);
  expect(pose.tracks.map(t=>t.name)).toEqual(['spine_02.quaternion']);
  expect(()=>overlayClips(clip,clip,['foot'])).toThrow('Unbound');
  const orient = orientBoundary(actor,clip,[spine.name])!;
  for(const pitch of [.5,-.4,.5]){
    hips.rotation.x = pitch;
    orient(.5);
    expect(spine.getWorldQuaternion(new Quaternion()).angleTo(new Quaternion())).toBeCloseTo(0);
  }
});
