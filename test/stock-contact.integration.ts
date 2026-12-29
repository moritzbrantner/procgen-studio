import {loadStock,type ResidentModel} from './stock-fixture.ts';
import {doorContact} from '../projects/geometry/stock-mechanisms.ts';
import {expression} from '../projects/geometry/motion/expression.ts';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {AnimationMixer,Box3,Group,PropertyBinding,Vector3,type AnimationAction,type Object3D} from 'three';
import {fitting,type BoundAction,type Fixture} from '../projects/geometry/motion/contact.ts';
import {contactSurface} from '../projects/geometry/motion/fixture.ts';
import {checkResident} from '../projects/geometry/motion/catalog.ts';
import type {Assembly,ResidentClip} from '../projects/geometry/workshop.ts';

// Inspect the exported binary skin and hierarchy without requesting GPU textures.
globalThis.self=globalThis as Window & typeof globalThis;
globalThis.createImageBitmap=async()=>({width:1,height:1}) as ImageBitmap;
const [library,kit] = process.argv.slice(2) as [string,string];
const {models}: {models:ResidentModel[]} = await Bun.file(join(library,'index.json')).json();
const {parts}: {parts:Assembly[]} = await Bun.file(join(kit,'parts.json')).json();
globalThis.ProgressEvent ??= class {} as unknown as typeof ProgressEvent;
let holds=0;
let checks=0, transfers=0, rejected=0;
for(const {role,name,levels} of models.filter(m=>m.role)){
  for(const enabled of [false,true]) for(const level of levels){
    const file = Bun.file(join(library,name,level.path));
    const bytes = Buffer.from(await file.arrayBuffer());
    checkResident(bytes,role);
    const invalid = structuredClone(role);
    const overlay = invalid.clips.find(c=>c.overlay);
    if(overlay){
      overlay.overlay!.push('pelvis');
      assert.throws(()=>checkResident(bytes,invalid),/Unsafe overlay/);
      rejected++;
    }
    const {scene,animations}=await new GLTFLoader().parseAsync(await file.arrayBuffer(),'');
    const tool = scene.getObjectByName(PropertyBinding.sanitizeNodeName(role.attachment!.item.replace(/^equipment\./,'')))!;
    const hand = tool.parent;
    const mixer = new AnimationMixer(scene);
    let action: AnimationAction, idle;
    const movement=expression(scene);
    const solver = fitting(scene,role.attachment!.item,role.height,(t,elapsed)=>{
      movement.clear();
      action.time=t;
      mixer.update(0);
      movement.apply(elapsed!,{enabled,alternate:true,bearing:52});
    },()=>{idle=true;});
    for(const clip of role.clips.filter(c=>c.binding) as (ResidentClip & BoundAction)[]){
      const b=clip.binding!;
      const {box}=contactSurface(parts,b.part,b.surface);
      const fixture: Fixture={root:new Group(),surface:new Box3(new Vector3(...box.min),new Vector3(...box.max))};
      action=mixer.clipAction(animations.find(a=>a.name===clip.name)!).play();
      if (b.operation==='push') {
        Object.assign(fixture,doorContact(b.part,await loadStock(kit,parts,b.part)));
        const at=(node: Object3D)=>node.getWorldPosition(new Vector3());
        const [start,end]=clip.social!.doorPushSeconds!;
        for (const mirror of [false,true]) for (const shift of [-.04,0,.04]){
          const settings={mirror,shift,blocked:false,cancel:false,moving:false,height:1};
          for(let i=0;i<=36;i++){
            const t=i/60;
            const state=solver.sampleAt(clip,fixture,t,settings);
            assert.ok(!state.startsWith('Unavailable'),[mirror,shift,t,state].join(' '));
            if(t>=start && t<=end) {
              const palm=at(scene.getObjectByName('hand_l')!).lerp(at(scene.getObjectByName('middle_01_l')!),.78);
              assert.ok(palm.distanceTo(at(fixture.handle!))<.002);
              assert.ok(Math.abs(at(fixture.handle!).x-(mirror ? .1 : .24)*role.height-shift)<1e-5);
              holds++;
            }
            assert.equal(tool.parent,hand);
          }
          assert.match(solver.sampleAt(clip,fixture,start,{...settings,blocked:true}),/blocked/);
          assert.match(solver.sampleAt(clip,fixture,end,{...settings,shift:.5}),/out of reach/);
        }
        solver.restore();
        movement.clear();
        action.stop();
        continue;
      }
      const place=b.operation==='place';
      const event=clip.markers?.[b.marker!] as number;
      const duration=place?4*event:clip.durationSeconds;
      for(const height of place?[.75,.8,.85]:[.4,.45,.5]){
        for(const shift of [0,.05]){
          const settings={height,shift,moving:shift!==0,blocked:false,cancel:false};
          let previous=hand;
          const frames=Math.ceil(duration*60);
          for(let i=0;i<=frames;i++){
            const t=duration*i/frames;
            const result=solver.sampleAt(clip,fixture,t,settings);
            assert.ok(!result.startsWith('Unavailable'),[name,clip.name,height,t,result].join(' '));
            if(place){
              assert.equal(tool.parent===fixture.root,t>=event-1e-6 && t<3*event-1e-6);
              if(previous!==tool.parent){
                const attached=tool.getWorldPosition(new Vector3());
                solver.sampleAt(clip,fixture,t-1e-6,settings);
                assert.ok(attached.distanceTo(tool.getWorldPosition(new Vector3()))<.002);
                solver.sampleAt(clip,fixture,t,settings);
                previous=tool.parent;
                transfers++;
              }
            }
            checks++;
          }
          if(place){
            solver.sampleAt(clip,fixture,duration,{...settings,cancel:true});
            assert.equal(tool.parent===fixture.root,true);
          }
          idle=false;
          assert.match(solver.sampleAt(clip,fixture,duration,{...settings,blocked:true}),/blocked/);
          assert.equal(idle,true);
          assert.ok(tool.parent===hand);
          assert.match(solver.sampleAt(clip,fixture,duration,{...settings,shift:.5}),/out of reach/);
          solver.restore();
        }
      }
      movement.clear();
      action.stop();
    }
  }
}
assert.ok(holds>0 && checks>0 && transfers>0 && rejected>0);
console.log({holds,checks,transfers,rejected});
