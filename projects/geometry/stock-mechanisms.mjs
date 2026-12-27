import {Group,Object3D,Vector3} from 'three';
import catalog from './steampunk/mechanisms.json';
import {drive,hinge,tooth} from './motion/mechanism.ts';
import {playbackControls} from './stock-playback.ts';

export function mechanisms(parts) {
  const available = key=>parts.some(p=>p.key===key);
  return catalog.flatMap(rig=>{
    if (!rig.stock.every(available)) return [];
    const levels = rig.type==='drive'
      ? rig.pairs.filter(pair=>pair.every(n=>available('cog-'+n))).map(pair=>({variant:pair.join(' → '),pair}))
      : [{variant:'lod0'}];
    return levels.length ? [{key:rig.key,kind:'mechanism',options:{family:'Machinery'},contacts:[],rig,levels}] : [];
  });
}

export function doorContact(key,part) {
  const rig=catalog.find(c=>c.type==='hinge' && c.stock.includes(key));
  if (!rig) throw new Error('No hinged assembly for '+key);
  const {scene}=panelDoor(rig,part);
  return {root:scene,handle:scene.getObjectByName('Handle target')};
}

function panelDoor(rig,part) {
  const scene = new Group(), leaf = new Group();
  leaf.name = 'Hinge';
  const pivot = leaf.position.fromArray(rig.pivot);
  scene.add(part,leaf);
  const moving = [];
  part.traverse(node=>{ if (node.isMesh && rig.leaf.includes(node.material.name)) moving.push(node); });
  if (!rig.leaf.every(name=>moving.some(node=>node.material.name===name))) throw new Error('Incomplete leaf');
  for (const mesh of moving) {
    leaf.attach(mesh);
    mesh.scale.multiply(new Vector3(...rig.scale));
    mesh.position.y += rig.lift;
  }
  const handle = new Object3D();
  handle.name = 'Handle target';
  handle.position.fromArray(rig.handle).multiply(new Vector3(...rig.scale)).sub(pivot);
  handle.position.y += rig.lift;
  leaf.add(handle);
  return {scene,period:rig.period,hinged:true,sample(t,mirror){
    const pose = hinge(rig,t,mirror);
    scene.scale.x = mirror?-1:1;
    leaf.setRotationFromAxisAngle(new Vector3(...rig.axis),pose.turn);
    return Math.abs(pose.turn*180/Math.PI).toFixed(1)+'° · Handle (m) '+pose.handle.toArray().map(n=>n.toFixed(2)).join('  ');
  }};
}

function transmission(rig,[first,second],stock) {
  const scene = new Group();
  scene.rotation.x = Math.PI/2;
  const axis = new Vector3(...rig.axis);
  const origin = new Vector3(...rig.pivot);
  function mount(key,name,at,scale) {
    const part = stock.get(key).clone();
    part.name = name;
    part.position.copy(at);
    part.scale.fromArray(scale);
    scene.add(part);
    return part;
  }
  function wheel(n,name,at) {
    const gear = rig.gears.find(g=>g.teeth===n);
    const scale = (rig.pitch*n-.068)/gear.diameter;
    const axle = mount('pipe-1',name+' shaft',at.clone().addScaledVector(axis,-.34),[n*.034,.5,n*.034]);
    const wheel = mount('cog-'+n,name,at,[scale,scale,scale]);
    let changed = 0;
    wheel.traverse(node=>{
      if (!node.isMesh) return;
      const pos = node.geometry.attributes.position;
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
    return radians=>{
      wheel.setRotationFromAxisAngle(axis,radians);
      axle.quaternion.copy(wheel.quaternion);
    };
  }
  const a = wheel(first,'Driver',origin);
  const b = wheel(second,'Follower',drive(rig,first,second,0).center);
  const rod = mount('pipe-1','Connecting rod',origin,[.42,rig.rod,.42]);
  const pin = mount('bolt','Crank pin',origin,[1.45,2,1.45]);
  const piston = mount('pipe-1','Piston',origin,[.93,.7,.93]);
  const slide = new Vector3(...rig.slide);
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

function gcd(a,b) { return b ? gcd(b,a%b) : a; }

export async function machine(rig,level,load,dispose) {
  const stock = new Map();
  try {
    for(const key of [...rig.stock,...(level.pair??[]).map(n=>'cog-'+n)]) stock.set(key,await load(key));
    return rig.type==='hinge' ? panelDoor(rig,stock.get('door')) : transmission(rig,level.pair,stock);
  } catch(error) {
    for(const part of stock.values()) dispose(part);
    throw error;
  }
}

export function machinePanel(aside,model,render) {
  const panel = document.getElementById('motion-controls').content.firstElementChild.cloneNode(true);
  panel.querySelector('h2').textContent = 'Mechanism';
  panel.querySelector('select').remove();
  panel.querySelector('.weather-controls').remove();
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
  return {dispose:controls.dispose,replace(next){
    const t = controls.currentTime();
    model = next;
    controls.select(next.period);
    controls.seek(t%next.period);
  }};
}
