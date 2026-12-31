import assert from 'node:assert/strict';
import {join} from 'node:path';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {residentRig} from '../projects/geometry/motion/rig.ts';
import {compile} from '../projects/geometry/motion/trace.ts';
import {checkResident} from '../projects/geometry/motion/catalog.ts';
import type {Point} from '../projects/geometry/motion/trace.ts';
import type {ResidentModel} from './stock-fixture.ts';

globalThis.self=globalThis as Window & typeof globalThis;
globalThis.createImageBitmap=async()=>({width:1,height:1}) as ImageBitmap;
const library = process.argv[2]!;
const {models}: {models:ResidentModel[]} = await Bun.file(join(library,'index.json')).json();
const actors = models.filter(m=>m.role);
assert.ok(actors.length>=2);
const gaits: [clip:string,speed:number,x:number,z:number][] = [
  ['Walk_Loop',1,0,1],['Walk_Bwd_Loop',1,0,-1],
  ['Walk_Strafe_Left_Loop',.9,1,0],['Walk_Strafe_Right_Loop',.9,-1,0],
  ['Jog_Fwd_Loop',4,0,1],['Jog_Bwd_Loop',4,0,-1],
  ['Jog_Strafe_Left_Loop',1.45,1,0],['Jog_Strafe_Right_Loop',1.45,-1,0],
  ['Run_Fwd_Loop',7,0,1],
];
type Measured = Required<NonNullable<ReturnType<ReturnType<typeof residentRig>['measure']>>> & {peakDrift:number};
for (const {role,name,levels} of actors) {
  const bytes = await Bun.file(join(library,name,levels[0]!.path)).arrayBuffer();
  const invalid = structuredClone(role);
  invalid.clips.find(c=>c.name==='Walk_Loop')!.travelAxis = [2,0];
  assert.throws(()=>checkResident(Buffer.from(bytes),invalid),/travel axis/);
  const {scene,animations}=await new GLTFLoader().parseAsync(bytes,'');
  const rig = residentRig(scene,animations,role);
  for (const [clip,speed,x,z] of gaits) {
    const source = role.clips.find(c=>c.name===clip)!;
    assert.deepEqual(source.travelAxis,[x,z]);
    assert.ok(source.support!.length>=2);
    function path(origin: Point) {
      return compile({origin,duration:3,cues:[
        {at:0,action:'walk',x:origin.x+x*24,z:origin.z+z*24,speed,facing:0},
      ]});
    }
    const trace = path({x:0,z:0});
    rig.fit(true);
    assert.equal(rig.sample(trace,.7,.2).mix[0]!.name,clip);
    const fixed = rig.measure(trace,2.4,.2,'foot_r') as Measured;
    assert.ok(fixed.markedFrames>=40 && fixed.peakDrift<.001,name+' '+clip);
    rig.fit(true,'Moving deck');
    const moving = rig.measure(trace,2.4,.2,'foot_r') as Measured;
    assert.deepEqual(moving.contacts,fixed.contacts);
    assert.ok(moving.markedFrames===fixed.markedFrames);
    assert.ok(Math.abs(moving.peakDrift-fixed.peakDrift)<1e-5);
    // Compare the actual sampled skeleton after a teleport, a time reversal
    // and a return to the same phase. Compute the carrier motion independently.
    const t = fixed.contacts.find(c=>c.support.length)!.frame/60;
    const shifted = path({x:8,z:-9});
    rig.sample(trace,t,.2);
    const before = rig.position('foot_r')!;
    rig.sample(shifted,t,.2);
    const delta = rig.position('foot_r')!.sub(before);
    const angle = .6*Math.sin(t*1.1);
    assert.ok(Math.abs(delta.x-(8*Math.cos(angle)-9*Math.sin(angle)))<1e-5);
    assert.ok(Math.abs(delta.z-(-9*Math.cos(angle)-8*Math.sin(angle)))<1e-5);
    rig.sample(trace,0,.2);
    rig.sample(trace,t,.2);
    assert.ok(rig.position('foot_r')!.distanceTo(before)<1e-5);
    console.log(name,clip,fixed.markedFrames,Math.round(fixed.peakDrift*1000));
  }
  rig.dispose();
}
