import {Group,Mesh,Object3D,Vector3} from 'three';
import catalog from './steampunk/mechanisms.json';
import {drive,hinge,tooth} from './motion/mechanism.ts';
import {playbackControls} from './stock-playback.ts';
import type {DriveRig,HingeRig,Moving,MovingLevel,Rig} from './workshop.ts';

const rigs = catalog as Rig[];
/** A working mechanism: its scene, how long one round takes, and its pose at a time, which it also describes. */
export type Machine = {scene:Object3D; period:number; hinged?:boolean; sample:(t:number,mirror?:boolean)=>string};
type Triple = [number,number,number];
const vector = (values:number[])=>new Vector3().fromArray(values);

export function mechanisms(parts:readonly {key:string}[]):Moving[] {
  const available = (key:string)=>parts.some(p=>p.key===key);
  return rigs.flatMap((rig):Moving[]=>{
    if (!rig.stock.every(available)) return [];
    const levels:MovingLevel[] = rig.type==='drive'
      ? rig.pairs.filter(pair=>pair.every(n=>available('cog-'+n))).map(pair=>({variant:pair.join(' → '),pair}))
      : [{variant:'lod0'}];
    return levels.length ? [{key:rig.key,kind:'mechanism',options:{family:'Machinery'},contacts:[],rig,levels}] : [];
  });
}

export function doorContact(key:string,part:Object3D):{root:Object3D;handle?:Object3D} {
  const rig=rigs.find((c):c is HingeRig=>c.type==='hinge' && c.stock.includes(key));
  if (!rig) throw new Error('No hinged assembly for '+key);
  const {scene}=panelDoor(rig,part);
  const handle = scene.getObjectByName('Handle target');
  return {root:scene,...(handle ? {handle} : {})};
}

/** The names of a mesh's materials. */
const materialNames = (mesh:Mesh)=>[mesh.material].flat().map(material=>material.name);

function panelDoor(rig:HingeRig,part:Object3D):Machine {
  const scene = new Group(), leaf = new Group();
  leaf.name = 'Hinge';
  const pivot = leaf.position.fromArray(rig.pivot);
  scene.add(part,leaf);
  const moving:Mesh[] = [];
  part.traverse(node=>{ if (node instanceof Mesh && materialNames(node).some(name=>rig.leaf.includes(name))) moving.push(node); });
  if (!rig.leaf.every(name=>moving.some(node=>materialNames(node).includes(name)))) throw new Error('Incomplete leaf');
  for (const mesh of moving) {
    leaf.attach(mesh);
    mesh.scale.multiply(vector(rig.scale));
    mesh.position.y += rig.lift;
  }
  const handle = new Object3D();
  handle.name = 'Handle target';
  handle.position.fromArray(rig.handle).multiply(vector(rig.scale)).sub(pivot);
  handle.position.y += rig.lift;
  leaf.add(handle);
  return {scene,period:rig.period,hinged:true,sample(t,mirror=false){
    const pose = hinge(rig,t,mirror);
    scene.scale.x = mirror?-1:1;
    leaf.setRotationFromAxisAngle(vector(rig.axis),pose.turn);
    return Math.abs(pose.turn*180/Math.PI).toFixed(1)+'° · Handle (m) '+pose.handle.toArray().map(n=>n.toFixed(2)).join('  ');
  }};
}

function transmission(rig:DriveRig,[first,second]:[number,number],stock:ReadonlyMap<string,Object3D>):Machine {
  const scene = new Group();
  scene.rotation.x = Math.PI/2;
  const axis = vector(rig.axis);
  const origin = vector(rig.pivot);
  function mount(key:string,name:string,at:Vector3,scale:Triple) {
    const part = stock.get(key)?.clone();
    if (!part) throw new Error('Missing stock '+key);
    part.name = name;
    part.position.copy(at);
    part.scale.fromArray(scale);
    scene.add(part);
    return part;
  }
  function wheel(n:number,name:string,at:Vector3) {
    const gear = rig.gears.find(g=>g.teeth===n);
    if (!gear) throw new Error('No gear with '+n+' teeth');
    const scale = (rig.pitch*n-.068)/gear.diameter;
    const axle = mount('pipe-1',name+' shaft',at.clone().addScaledVector(axis,-.34),[n*.034,.5,n*.034]);
    const wheel = mount('cog-'+n,name,at,[scale,scale,scale]);
    let changed = 0;
    wheel.traverse(node=>{
      if (!(node instanceof Mesh)) return;
      const pos = node.geometry.getAttribute('position');
      for(let i=0;i<pos.count;i++) {
        const fitted = tooth(pos.getX(i),pos.getZ(i),gear,rig.pitch);
        if (!fitted) continue;
        pos.setXYZ(i,fitted[0]/scale,pos.getY(i),fitted[1]/scale);
        changed++;
      }
      pos.needsUpdate = true;
      node.geometry.computeBoundingSphere();
      node.geometry.computeBoundingBox();
    });
    if (changed<8*n) throw new Error('Missing teeth on '+name);
    return (radians:number)=>{
      wheel.setRotationFromAxisAngle(axis,radians);
      axle.quaternion.copy(wheel.quaternion);
    };
  }
  const a = wheel(first,'Driver',origin);
  const b = wheel(second,'Follower',drive(rig,first,second,0).center);
  const rod = mount('pipe-1','Connecting rod',origin,[.42,rig.rod,.42]);
  const pin = mount('bolt','Crank pin',origin,[1.45,2,1.45]);
  const piston = mount('pipe-1','Piston',origin,[.93,.7,.93]);
  const slide = vector(rig.slide);
  const up = new Vector3(0,1,0);
  piston.quaternion.setFromUnitVectors(up,slide);
  const base = origin.clone().addScaledVector(slide,rig.rod+rig.crank+.19).addScaledVector(axis,.23);
  const sleeve = mount('pipe-1','Cylinder',base,[1.8,.72,1.8]);
  sleeve.quaternion.copy(piston.quaternion);
  const valve = mount('valve','Valve',base.clone().addScaledVector(slide,.4).addScaledVector(axis,.28),[1,1,1]);
  mount('flange','Valve base',valve.position.clone().addScaledVector(axis,-.12),[1,1,1]);
  return {scene,period:rig.period*second/gcd(first,second),sample(t){
    const pose = drive(rig,first,second,t);
    a(pose.driver);
    b(pose.follower);
    rod.position.copy(pose.pin).addScaledVector(axis,.23);
    rod.quaternion.setFromUnitVectors(up,pose.head.clone().sub(pose.pin).normalize());
    piston.position.copy(pose.head).addScaledVector(axis,.23);
    pin.position.copy(pose.pin).addScaledVector(axis,.29);
    valve.setRotationFromAxisAngle(axis,pose.valve);
    return first+' → '+second+' teeth · '+(-first/second).toFixed(3)+'× · Piston '+Math.round(pose.extension*1000)+' mm';
  }};
}

function gcd(a:number,b:number):number { return b ? gcd(b,a%b) : a; }

export async function machine(rig:Rig,level:Pick<MovingLevel,'pair'>,load:(key:string)=>Promise<Object3D>,dispose:(part:Object3D)=>void):Promise<Machine> {
  const stock = new Map<string,Object3D>();
  try {
    for(const key of [...rig.stock,...(level.pair??[]).map(n=>'cog-'+n)]) stock.set(key,await load(key));
    if (rig.type==='drive') {
      if (!level.pair) throw new Error('Choose a pair of gears');
      return transmission(rig,level.pair,stock);
    }
    const door = stock.get('door');
    if (!door) throw new Error('Missing stock door');
    return panelDoor(rig,door);
  } catch(error) {
    for(const part of stock.values()) dispose(part);
    throw error;
  }
}

/** A fresh copy of the page's transport and motion controls. */
export function motionTemplate():HTMLElement {
  const template = document.querySelector<HTMLTemplateElement>('#motion-controls');
  const panel = template?.content.firstElementChild?.cloneNode(true);
  if (!(panel instanceof HTMLElement)) throw new Error('The page has no motion controls');
  return panel;
}

export function machinePanel(aside:HTMLElement,model:Machine,render:()=>void) {
  const panel = motionTemplate();
  const heading = panel.querySelector('h2');
  if (heading) heading.textContent = 'Mechanism';
  panel.querySelector('select')?.remove();
  panel.querySelector('.weather-controls')?.remove();
  const mirror = document.createElement('input'), output = document.createElement('output');
  mirror.type = 'checkbox';
  if (model.hinged) {
    const label = document.createElement('label');
    label.append(mirror,' Mirror hinge');
    panel.append(label);
  }
  panel.append(output);
  aside.replaceChildren(panel);
  const controls = playbackControls(panel,t=>{output.value = model.sample(t,mirror.checked);},render);
  controls.select(model.period);
  mirror.onchange = ()=>controls.seek(controls.currentTime());
  return {dispose:controls.dispose,replace(next:Machine){
    const t = controls.currentTime();
    model = next;
    controls.select(next.period);
    controls.seek(t%next.period);
  }};
}
