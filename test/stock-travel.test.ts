import {Vector3} from 'three';
import {knee,foothold} from '../projects/geometry/motion/placement.ts';
import {surfaces,offset} from '../projects/geometry/motion/surface.ts';
import {fittedLayers} from '../projects/geometry/motion/gait.ts';
import {expect, test} from 'bun:test';
import {compile, example} from '../projects/geometry/motion/trace.ts';
import {chooseGait,cycles,groundDistance,travel} from '../projects/geometry/motion/travel.ts';

const gaits = new Map([
  ['Walk_Loop',{name:'Walk_Loop',duration:1,stride:1}],
  ['Run_Fwd_Loop',{name:'Run_Fwd_Loop',duration:.8,stride:3}],
]);

test('advance only by accepted relative distance, including a block and a moving deck',()=>{
  const take = example(1);
  take.cues.splice(1);
  const trace = compile(take);
  expect(travel(trace,3).metres).toBe(1.8);
  expect(cycles(trace,3,gaits)).toBe(cycles(trace,2,gaits));
  expect(groundDistance({x:1,z:2},{x:2,z:5},{x:1,z:3})).toBe(0);
  expect(groundDistance({x:1,z:2},{x:2,z:6},{x:1,z:3})).toBe(1);
  expect(cycles(compile(example(.2)),.5,gaits)).toBeCloseTo(.1);
});

test('gait changes preserve phase and turn rate stays bounded on reversal',()=>{
  const take = example(1);
  take.cues[1]!.z = -4;
  take.cues[1]!.speed = 3;
  const trace = compile(take);
  expect(chooseGait(travel(trace,.66),gaits).name).toBe('Run_Fwd_Loop');
  expect(cycles(trace,.65,gaits)).toBeCloseTo(.65);
  expect(cycles(trace,.75,gaits)).toBeCloseTo(.75);
  expect(travel(trace,.65).yaw).toBeCloseTo(0);
  expect(travel(trace,.66).yaw).toBeCloseTo(.07);
  expect(travel(trace,1.3).metres).toBeCloseTo(2.45);
});

test('two-bone reach keeps segment lengths and rejects a teleport',()=>{
  const hip = new Vector3(0,1,0), shin = new Vector3(0,.55,.15), ankle = new Vector3(0,.1,0);
  const target = new Vector3(.1,.2,.12);
  const bent = knee(hip,shin,ankle,target)!;
  expect(hip.distanceTo(bent)).toBeCloseTo(hip.distanceTo(shin));
  expect(target.distanceTo(bent)).toBeCloseTo(ankle.distanceTo(shin));
  expect(bent.z).toBeGreaterThan(0);
  expect(knee(hip,shin,ankle,new Vector3(8,0,0))).toBeUndefined();
});

test('release on a ledge or split stair and follow a slope or moving deck',()=>{
  const a = new Vector3(0,0,.28), b = new Vector3(0,0,.48);
  expect(foothold(surfaces.Steps,a,b,0)).toBeUndefined();
  expect(foothold(surfaces.Ledge,a,new Vector3(0,0,1.42),0)).toBeUndefined();
  expect(foothold(surfaces.Slope,a,b,0)?.normal.z).toBeLessThan(0);
  const dx = offset('Moving deck',1);
  expect(dx).toBeGreaterThan(.5);
  expect(groundDistance({x:0,z:0},{x:dx,z:0},{x:dx,z:0})).toBe(0);
});

test('a guard target never redirects an outgoing walk into a strafe',()=>{
  const take = example(1);
  take.cues[2]!.x = -10;
  const trace = compile(take);
  const available = new Map(gaits);
  available.set('Walk_Strafe_Right_Loop',{name:'Walk_Strafe_Right_Loop',stride:.5,duration:1});
  const layers = fittedLayers(trace,1.26,{action:'walk',age:1.26,weight:.9},available,new Map());
  expect(layers[0]!.name).toBe('Walk_Loop');
});

test('matched phase carries a walk through jog into run without playing a missing gait',()=>{
  const take = example(1);
  take.cues = [1,2,4].map((speed,i)=>({at:i,action:'walk',speed,x:0,z:30,facing:null}));
  const trace = compile(take);
  const available = new Map(gaits);
  available.set('Jog_Fwd_Loop',{name:'Jog_Fwd_Loop',stride:1.6,duration:.8});
  const durations = new Map([...available].map(([key,g])=>[key,g.duration]));
  for (const t of [1.07,2.07]) {
    const mix = fittedLayers(trace,t,{action:'walk',age:t,weight:1},available,durations);
    expect(mix).toHaveLength(2);
    expect(mix[0]!.weight).toBeCloseTo(.5);
    expect(mix[0]!.seconds/durations.get(mix[0]!.name)!).toBeCloseTo(mix[1]!.seconds/durations.get(mix[1]!.name)!);
  }
  const sparse = new Map([['Walk_Loop',available.get('Walk_Loop')!]]);
  expect(chooseGait(travel(trace,2.5),sparse).name).toBe('Walk_Loop');
});

test('only a completed guard needs its authored exit',()=>{
  const durations = new Map([['Guard_Enter',.3],['Guard_Exit',.3]]);
  for (const delay of [.08,.24,.3,1]) {
    const take = example(1);
    const stop = take.cues[3]!.at = 1.25+delay;
    const mix = fittedLayers(compile(take),stop+.1,{action:'stop',age:.1,weight:.5},gaits,durations);
    expect(mix[0]!.name).toBe(delay<.3?'Idle_Loop':'Guard_Exit');
  }
});
