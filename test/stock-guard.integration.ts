import assert from 'node:assert/strict';
import {join} from 'node:path';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {Line3,Vector3} from 'three';
import {residentRig} from '../projects/geometry/motion/rig.ts';
import {compile,frame,guardDelay,type Action} from '../projects/geometry/motion/trace.ts';

globalThis.self=globalThis as Window & typeof globalThis;
globalThis.createImageBitmap=async()=>({width:1,height:1}) as ImageBitmap;
const library = process.argv[2]!;
const {models}=await Bun.file(join(library,'index.json')).json();
const watch=models.find((m: {role?:{attachment?:{blade?:unknown}}})=>m.role?.attachment?.blade);
const bytes=await Bun.file(join(library,watch.name,watch.levels[0].path)).arrayBuffer();
const {scene,animations}=await new GLTFLoader().parseAsync(bytes,'');
const rig=residentRig(scene,animations,watch.role);
const duration=(name: string)=>animations.find(c=>c.name===name)!.duration;
const walk=duration('Walk_Loop');
const speed=watch.role.clips.find((c: {name:string})=>c.name==='Walk_Loop').strideMeters/walk;
const blade=[...rig.points.values()].find(p=>p.node.userData.role==='hit')!;
const hurts=[...rig.points.values()].filter(p=>p.node.userData.role==='hurt');
assert.ok(hurts.length>=5);
const socket=[...rig.points.values()].find(p=>p.label.startsWith('Socket'))!.node;
const hand=rig.points.get('hand_r')!.node;
const tip=()=>blade.node.localToWorld(blade.offset.clone());
const point=new Vector3();
const relative=()=>hand.worldToLocal(socket.getWorldPosition(new Vector3()));
const grip=relative();
const radius=blade.node.getWorldScale(new Vector3()).x;
for (const fade of [0,.1,.2,.35,'entry']) {
  const fitted=fade==='entry';
  rig.fit(fitted);
  const blend=fitted?.2:fade as number;
  const span=fitted?duration('Guard_Enter'):fade as number;
  for (const release of [.6,.08,.137,.24,.31]) {
    const cancel=release<.4;
    let first=0,peak=0,jump=0,slip=0,depth=0,releaseJump=0,lateExits=0,remaining=0,supported=0;
    for (let k=0;k<120;k++) {
      const at=walk*(1+k/120);
      const cue=(action: Action,t: number)=>({at:t,action,x:0,z:30,speed,facing:0});
      const trace=compile({origin:{x:0,z:0},duration:at+1,cues:[
        cue('walk',0),cue('guard',at),cue('stop',at+release),
      ]});
      rig.sample(trace,at-frame,blend);
      let before=tip(),velocity: Vector3|undefined;
      for(let i=0;i<=24;i++) {
        const pose=rig.sample(trace,at+i*frame,blend);
        const end=tip();
        const v=end.clone().sub(before);
        if (i===(span===0?0:1)) first=Math.max(first,v.length());
        peak=Math.max(peak,v.length());
        if (velocity) jump=Math.max(jump,velocity.distanceTo(v)/frame);
        if (velocity && i*frame>=release && i*frame<release+.08) {
          releaseJump=Math.max(releaseJump,velocity.distanceTo(v)/frame);
        }
        before=end;
        velocity=v;
        if (i>0 && pose.support.length) supported++;
        if (release<span && pose.mix.some(c=>c.name==='Guard_Exit')) lateExits++;
        const shaft=new Line3(blade.node.localToWorld(blade.offset.clone().negate()),end);
        slip=Math.max(slip,relative().distanceTo(grip));
        for (const {node} of hurts) {
          const center=node.getWorldPosition(new Vector3());
          const gap=shaft.closestPointToPoint(center,true,point).distanceTo(center);
          depth=Math.max(depth,radius+node.userData.radius*node.getWorldScale(point).x-gap);
        }
      }
      const ready=guardDelay(trace,at+1,span);
      assert.equal(ready,span>release?undefined:span);
      if (ready!==undefined && release>ready) {
        const pose=rig.sample(trace,at+ready+1e-6,blend);
        assert.equal(pose.mix.length,1);
        assert.equal(pose.mix[0]!.name,'Sword_Idle');
      }
      if (cancel) remaining+=rig.sample(trace,at+.9,blend).mix.filter(c=>c.name!=='Idle_Loop').length;
    }
    console.log(JSON.stringify({fade,release,releaseJump,first,peak,jump,slip,depth,lateExits,remaining,supported}));
    assert.ok(slip<1e-5 && !remaining && !supported);
    if (fitted && release<span) {
      assert.equal(lateExits,0);
      assert.equal(depth,0);
      if (release===.08) assert.ok(peak<.07 && releaseJump<1.2);
      if (release===.137) assert.ok(releaseJump<2);
      if (release===.24) assert.ok(releaseJump<5);
    }
  }
}

// Re-enter during release. The old and new entry instances need independent clocks.
const sequence=compile({origin:{x:0,z:0},duration:3,cues:([
  ['walk',0],['guard',1],['stop',1.08],['guard',1.14],['stop',1.22],['guard',1.25],
] as [action:Action,at:number][]).map(([action,at])=>({at,action,x:0,z:10,speed,facing:0}))});
function replay(time: number) {
  const {mix}=rig.sample(sequence,time,.2);
  assert.ok(Math.abs(mix.reduce((sum,c)=>sum+c.weight,0)-1)<1e-6);
  assert.ok(!mix.some(c=>c.name==='Guard_Exit'));
  return {mix,end:tip()};
}
const poses=Array.from({length:42},(_,i)=>replay(1+i*frame));
assert.ok(poses.some(({mix})=>mix.filter(c=>c.name==='Guard_Enter').length>=2));
assert.deepEqual(poses.at(-1)!.mix.map(c=>c.name),['Sword_Idle']);
for (let i=poses.length-1;i>=0;i--) {
  assert.ok(poses[i]!.end.distanceTo(replay(1+i*frame).end)<1e-6);
}
rig.dispose();
