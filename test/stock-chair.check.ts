import assert from 'node:assert/strict';
import {join} from 'node:path';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {Box3,Group,Vector3} from 'three';
import {chairTrip,route} from '../projects/geometry/motion/chair.ts';
import {contactSurface} from '../projects/geometry/motion/fixture.ts';
import {soles} from '../projects/geometry/motion/support.ts';
import type {Assembly} from '../projects/geometry/workshop.ts';
import type {ResidentModel} from './stock-fixture.ts';

globalThis.self=globalThis as Window & typeof globalThis;
globalThis.createImageBitmap=async()=>({width:1,height:1}) as ImageBitmap;
const [library,kit] = process.argv.slice(2) as [string,string];
const {models}: {models:ResidentModel[]} = await Bun.file(join(library,'index.json')).json();
const {parts}: {parts:Assembly[]} = await Bun.file(join(kit,'parts.json')).json();
let tests=0, step=0, heightError=0, heelError=0;
for(const {role,name,levels} of models.filter(m=>m.role)) {
  for(const entry of role.clips.filter(c=>c.binding?.operation==='sit')){
    const plan=route(role.clips,entry);
    assert.ok(plan);
    assert.equal(route(role.clips.filter(c=>c!==plan.exit),entry),undefined);
    const {box}=contactSurface(parts,entry.binding!.part,entry.binding!.surface);
    const fixture={root:new Group(),surface:new Box3(new Vector3(...box.min),new Vector3(...box.max))};
    for(const level of levels){
      const bytes=await Bun.file(join(library,name,level.path)).arrayBuffer();
      const {scene,animations}=await new GLTFLoader().parseAsync(bytes,'');
      const trip=chairTrip(scene,new Map(animations.map(a=>[a.name,a])),role.height,plan,role.attachment);
      const points=soles(scene);
      const at=(name: string)=>scene.getObjectByName(name)!.getWorldPosition(new Vector3());
      const pelvis=()=>scene.getObjectByName('pelvis')!.getWorldPosition(new Vector3());
      for (const height of [.4,.45,.5]) for(const moving of [false,true]){
        const settings={height,shift:.02,moving,blocked:false,cancel:false,interrupt:false,blockedExit:false};
        let last: Vector3|undefined;
        for(let i=0;i<=Math.floor(plan.duration*60);i++) {
          const t=i/60;
          const state=trip.draw(fixture,t,settings);
          assert.ok(!state.startsWith('Unavailable'),[height,moving,t,state].join(' '));
          const current=pelvis();
          if(last) step=Math.max(step,last.distanceTo(current));
          if(state.startsWith('Seated')){
            const grip=scene.getObjectByName('toolhammer')!.localToWorld(new Vector3(...role.attachment!.rest!.secondGrip));
            assert.ok(grip.distanceTo(at('hand_l').lerp(at('middle_01_l'),.78))<.002);
            assert.equal(scene.getObjectByName('toolhammer')!.parent!.name,'hand_rweapon');
            const expected=height+(entry.social!.seatPelvis![1]-entry.social!.seatHeightMeters!)*role.height;
            heightError=Math.max(heightError,Math.abs(current.y-expected));
            for(const side of ['l','r']){
              const heel=points.get(side+'.heel')!;
              heelError=Math.max(heelError,Math.abs(heel.bone.localToWorld(heel.offset.clone()).y));
            }
          }
          last=current;
          tests++;
        }
        trip.draw(fixture,3,settings);
        const seated=pelvis();
        assert.match(trip.draw(fixture,3,{...settings,shift:.5}),/out of reach/);
        assert.match(trip.draw(fixture,3,{...settings,blocked:true}),/blocked approach/);
        assert.match(trip.draw(fixture,3,{...settings,interrupt:true}),/Interrupted/);
        assert.ok(pelvis().y>seated.y+.15);
        assert.match(trip.draw(fixture,plan.duration,{...settings,blockedExit:true}),/Exit blocked/);
        trip.draw(fixture,3,settings);
        assert.ok(pelvis().distanceTo(seated)<1e-5);
      }
      trip.dispose();
      assert.equal(scene.position.length(),0);
    }
  }
}
console.log({tests,step,heightError,heelError});
assert.ok(tests>0 && step<.08 && heightError<.01 && heelError<.002);
