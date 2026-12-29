import {expect, test} from 'bun:test';
import * as THREE from 'three';
import {probes, worldPoint, residentRig} from '../projects/geometry/motion/rig.ts';
import {readTake, compile, example, pose, layers, entrance, guardDelay, type Route} from '../projects/geometry/motion/trace.ts';

test('sampling a turn and a guard depends only on the timestamp, even after a seek',()=>{
  const take = example(1);
  const a = compile(take);
  expect(pose(a,.5).z).toBe(.5);
  for(const hz of [30,60,120,144]) {
    const changes = new Set();
    for(let i=0;i<=hz*3;i++) changes.add(pose(a,i/hz).index);
    expect([...changes]).toEqual([1,2,3,4]);
    expect(pose(a,2).x).toBe(pose(a,1.25).x);
    expect(pose(a,.5).z).toBe(.5);
  }
  const b = compile({...take,cues:take.cues.map((cue,i)=>i===1?{...cue,x:-1}:cue)});
  expect(pose(b,.6)).toEqual(pose(a,.6));
  expect(pose(b,.7).x).toBeLessThan(0);
  expect(pose(a,.7).x).toBeGreaterThan(0);
  expect(()=>compile({...take,cues:take.cues.toReversed()})).toThrow('Invalid');
});

test('interruption preserves the mixture, equal time ordering and guard timing',()=>{
  const take = example(1);
  const trace = compile(take);
  expect(layers(trace,1.25,0)).toEqual([{action:'guard',weight:1,age:0}]);
  expect(layers(trace,1.35,.2)[1]!.weight).toBeCloseTo(.5);
  expect(guardDelay(trace,3,.2)).toBe(.2);
  take.cues[3]!.at = 1.35;
  const interrupted = compile(take);
  expect(guardDelay(interrupted,3,.2)).toBeUndefined();
  expect(layers(interrupted,1.35,.2)).toEqual(layers(trace,1.35,.2));
  expect(layers(interrupted,1.4,.2).reduce((s,c)=>s+c.weight,0)).toBeCloseTo(1);
  take.cues[3]!.at = 1.25;
  expect(layers(compile(take),1.25,0)[0]!.action).toBe('stop');
});

test('door path uses world coordinates, reaches the target and holds',()=>{
  const take = entrance({path:[[4,0,-1],[4,0,-2],[4,0,-4]]} as Partial<Route> as Route,2);
  const trace = compile(take);
  expect(pose(trace,.3).x).toBe(4);
  expect(pose(trace,.3).z).toBeCloseTo(-1.6);
  expect(pose(trace,take.duration).z).toBe(-4);
  expect(layers(trace,2,.2)[0]!.action).toBe('stop');
});

test('the blade end uses local half extent, scale, rotation and the complete parent transform',()=>{
  const carrier = new THREE.Group(), hand = new THREE.Bone(), guide = new THREE.Object3D();
  carrier.position.set(1,2,3);
  carrier.scale.setScalar(2);
  hand.rotation.z = Math.PI/2;
  guide.scale.y = .4;
  guide.position.y = .1;
  guide.name = 'blade';
  guide.userData = { role:'hit',halfExtents:[1,1.5,1] };
  carrier.add(hand);
  hand.add(guide);
  const point = worldPoint(probes(carrier).get('blade')!);
  expect(point.x).toBeCloseTo(-.4);
  expect(point.y).toBeCloseTo(2);
  expect(point.z).toBeCloseTo(3);
  expect(probes(carrier).get('absent')).toBeUndefined();
});

test('same joint follows different transitions and restores an interrupted mix after arbitrary seeks',()=>{
  const root = new THREE.Group(), hand = new THREE.Bone();
  hand.name='hand';
  root.add(hand);
  const clips = ['Idle_Loop','Walk_Loop','Sword_Idle'].map((name,i)=>
    new THREE.AnimationClip(name,2,[new THREE.VectorKeyframeTrack('hand.position',[0,2],[0,i,0,0,i+1,0])]));
  const rig = residentRig(root,clips);
  const trace = compile(example(1));
  rig.sample(trace,1.35,0);
  expect(rig.position('hand')!.y).toBeCloseTo(2.05);
  rig.sample(trace,1.35,.2);
  expect(rig.position('hand')!.y).toBeCloseTo((1.675+2.05)/2);
  const before = rig.position('hand')!.toArray();
  const cut = rig.measure(trace,3,0,'hand')!;
  expect(cut.peak).toBeGreaterThan(rig.measure(trace,3,.2,'hand')!.peak);
  rig.sample(trace,1.35,.2);
  expect(rig.position('hand')!.toArray()).toEqual(before);
  expect(hand.position.y).toBe(0);
  rig.dispose();
});

test('only validated input is replayed, never reported observations',()=>{
  const take=example(1);
  const saved={source:'Workshop preview',units:'m',scene:'grid',take,measurements:[{peak:900}]};
  const json=JSON.stringify(saved);
  expect(readTake(json,'grid')).toEqual(take);
  expect(()=>readTake(json,'canal')).toThrow('matching ground');
  take.cues[1]!.at=45;
  expect(()=>readTake(JSON.stringify(saved),'grid')).toThrow('Invalid');
});

test('cancelling an entry releases the partial pose and a same-time stop never raises the blade',()=>{
  const take = example(1);
  take.cues[3]!.at = 1.33;
  const trace = compile(take);
  const guard = (t: number)=>layers(trace,t,.2,.3,.3).find(c=>c.action==='guard');
  expect(guard(1.33)!.age).toBeCloseTo(.08);
  expect(guard(1.330001)!.age).toBeCloseTo(.080001,8);
  expect(guard(1.48)!.age).toBeLessThan(.11);
  expect(guard(1.55)).toBeUndefined();
  expect(guard(1.33)!.age).toBeCloseTo(.08);
  take.cues[3]!.at = 1.25;
  expect(layers(compile(take),1.3,.2,.3,.3).some(c=>c.action==='guard')).toBe(false);
});
