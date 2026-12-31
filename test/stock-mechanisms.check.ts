import assert from 'node:assert/strict';
import {join} from 'node:path';
import {loadStock} from './stock-fixture.ts';
import {Box3,Vector3,type BufferGeometry,type Object3D} from 'three';
import {machine,mechanisms} from '../projects/geometry/stock-mechanisms.ts';
import {hinge} from '../projects/geometry/motion/mechanism.ts';
import type {Assembly,HingeRig,Moving} from '../projects/geometry/workshop.ts';

/** A node of a loaded model; the geometry is there where `isMesh` is set. */
type Node = Object3D & {isMesh?:boolean; geometry?:BufferGeometry};
type Point = [x:number,z:number];

globalThis.self=globalThis as Window & typeof globalThis;
globalThis.createImageBitmap=async()=>({width:1,height:1}) as ImageBitmap;
globalThis.ProgressEvent ??= class {} as unknown as typeof ProgressEvent;
const dir = process.argv[2]!;
const {parts}: {parts:Assembly[]} = await Bun.file(join(dir,'parts.json')).json();
const contacts=JSON.stringify(parts.map(p=>p.contacts));
const load=(key: string)=>loadStock(dir,parts,key);

// Recover the outer corners of the rectangular teeth from the loaded geometry.
// Test each tooth against its neighbours using the separating axis theorem.
function teeth(wheel: Object3D,n: number) {
  const rim=.031*n-.034;
  const groups=Array.from({length:n},()=>new Map<string,Point>());
  wheel.traverse((node: Node)=>{
    if(!node.isMesh)return;
    const pos=node.geometry!.attributes.position!;
    for(let i=0;i<pos.count;i++){
      const x=pos.getX(i)*wheel.scale.x,z=pos.getZ(i)*wheel.scale.z;
      const r=Math.hypot(x,z);
      if(Math.abs(r-rim)<1e-5 || r<rim-.026) continue;
      const k=(n+Math.round(Math.atan2(x,-z)*n/(2*Math.PI)))%n;
      groups[k]!.set([x,z].join(','),[x,z]);
    }
  });
  return groups.map(map=>{
    const corners=[...map.values()];
    assert.equal(corners.length,4);
    const center=corners.reduce<Point>(([u,v],[x,z])=>[u+x/4,v+z/4],[0,0]);
    const angle=([x,z]: Point)=>Math.atan2(z-center[1],x-center[0]);
    return corners.sort((a,b)=>angle(a)-angle(b));
  });
}
function rotated(polys: readonly Point[][],part: Object3D) {
  return polys.map(poly=>poly.map(([x,z]): Point=>{
    const p=new Vector3(x,0,z).applyQuaternion(part.quaternion).add(part.position);
    return [p.x,p.z];
  }));
}
function separated(a: readonly Point[],b: readonly Point[]){
  for(const poly of [a,b]){
    for(let i=0;i<2;i++){
      const [x,z]=poly[i]!, [u,v]=poly[i+1]!;
      const project=([s,t]: Point)=>s*(v-z)-t*(u-x);
      const left=a.map(project),right=b.map(project);
      if(Math.max(...left)<Math.min(...right) || Math.max(...right)<Math.min(...left)) return true;
    }
  }
  return false;
}
const entries=mechanisms(parts) as Extract<Moving,{kind:'mechanism'}>[];
assert.equal(entries.length,2);
for(const {rig,levels} of entries){
  for(const level of levels){
    const model=await machine(rig,level,load,()=>{});
    const {scene}=model;
    const find=(name: string)=>scene.getObjectByName(name)!;
    if(model.hinged){
      const leaf=find('Hinge'), handle=find('Handle target');
      const frame=scene.children.filter(n=>n!==leaf)[0]!;
      const fixed: Node[]=[];
      frame.traverse((n: Node)=>{if(n.isMesh)fixed.push(n);});
      assert.equal(fixed.length,3);
      for(const mirror of [false,true]){
        for(let i=0;i<=240;i++){
          const t=model.period*i/240;
          model.sample(t,mirror);
          scene.updateMatrixWorld(true);
          assert.ok(handle.getWorldPosition(new Vector3()).distanceTo(hinge(rig as HingeRig,t,mirror).handle)<1e-7);
          const box=new Box3().setFromObject(leaf,true);
          assert.ok(box.min.y>.096 && box.max.y<2.432);
          if(i===120) assert.ok(mirror?box.min.x>.25:box.max.x<-.25);
          // The two jambs share one primitive. Inspect the vertices of each moving part
          // at jamb depth, where one large frame AABB would also cover the air gap.
          leaf.traverse((node: Node)=>{
            if(!node.isMesh)return;
            const pos=node.geometry!.attributes.position!;
            for(let j=0;j<pos.count;j++){
              const v=new Vector3().fromBufferAttribute(pos,j).applyMatrix4(node.matrixWorld);
              if(Math.abs(v.z)<=.149) assert.ok(Math.abs(v.x)<.608,'jamb overlap');
            }
          });
        }
      }
      console.log('Both hinges, 482 poses, knob follows leaf');
    }else{
      const [a,b]=level.pair!;
      const left=find('Driver'),right=find('Follower');
      const first=teeth(left,a),second=teeth(right,b);
      const count=Math.ceil(model.period*120);
      let negative=false;
      for(let i=0;i<=count;i++){
        model.sample(i/120);
        const p=rotated(first,left).filter(poly=>poly.some(([x])=>x>.031*a-.04));
        const q=rotated(second,right).filter(poly=>poly.some(([x])=>x<.031*a+.04));
        for(const x of p)for(const y of q)assert.ok(separated(x,y),'gear overlap at '+i);
        if(i===0){
          right.rotation.y+=Math.PI/b;
          negative=p.some(x=>rotated(second,right).some(y=>!separated(x,y)));
        }
      }
      assert.ok(negative,'intentional tooth clash was missed');
      console.log(level.variant,count+1,'poses and deliberate phase error detected');
    }
    assert.equal(JSON.stringify(parts.map(p=>p.contacts)),contacts);
  }
}
