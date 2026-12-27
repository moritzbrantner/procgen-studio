import * as THREE from 'three';

export type Interval = {point: string; start: number; end: number};
type Descriptor = {
  name: string; travelAxis?:[number,number]; strideMeters?: number; support?: Interval[];
  strike?: {windupEnd:number; contactSeconds:number; recoveryStart:number};
  social?: {seatedSeconds?:number; standSeconds?:number};
  markers?: Record<string,number>;
  contact?: {seconds:number};
  source: {clip:string};
};
type Landmark = {bone: THREE.Object3D; offset: THREE.Vector3};

export function contains(span: Interval, time: number) {
  if (span.start > span.end) {
    return time >= span.start || time < span.end;
  }
  return time >= span.start && time < span.end;
}

// Resolve soles in the imported rest pose, before the first action is applied.
// Offsets in glTF bone space can differ from the source Blender bone axes.
const rest = new WeakMap<THREE.Object3D,Map<string,Landmark>>();
export function soles(root: THREE.Object3D) {
  const cached = rest.get(root);
  if (cached) { return cached; }
  const points = new Map<string,Landmark>();
  for (const side of ['l','r']) {
    for (const [key,name] of [['heel','foot'],['ball','ball'],['toe','ball_leaf']] as const) {
      const bone = root.getObjectByName(name+'_'+side);
      if (bone) {
        const world = bone.getWorldPosition(new THREE.Vector3());
        world.y = 0;
        points.set(side+'.'+key,{bone,offset:bone.worldToLocal(world)});
      }
    }
  }
  rest.set(root,points);
  return points;
}

export function maximumDrift(intervals: Interval[], duration: number, stride: number,
  sample: (name:string, time:number)=>THREE.Vector3 | undefined, axis:[number,number]=[0,1]) {
  let worst: {distance:number; time:number; point:string} | undefined;
  for (const span of intervals) {
    const end = span.end < span.start ? span.end+duration : span.end;
    const origin = sample(span.point,span.start);
    if (!origin) {
      return undefined;
    }
    for (let i=1; span.start+i/60<end-1e-7; i++) {
      const time = (span.start+i/60)%duration;
      const position = sample(span.point,time);
      if (!position) {
        return undefined;
      }
      position.x += axis[0]*stride*i/60/duration;
      position.z += axis[1]*stride*i/60/duration;
      const distance = position.distanceTo(origin);
      if (!worst || distance>worst.distance) {
        worst = {distance,time,point:span.point};
      }
    }
  }
  return worst;
}

type Binding = {points: Map<string,Landmark>; sample: (t:number)=>void};
type Role = {clips:Descriptor[];attachment?:{item:string; socket:string}};

export function review(panel: HTMLElement, scene: THREE.Scene, role: Role,
  seek: (t:number)=>void, render: ()=>void) {
  const view = document.createElement('div');
  view.className = 'support';
  panel.append(view);
  const helpers = new THREE.Group();
  scene.add(helpers);
  const grid = new THREE.GridHelper(4,20,0xa0b9ab,0x617979);
  helpers.add(grid);
  const dots = new Map<string,THREE.Mesh>();
  const toggle = document.createElement('input');
  toggle.type = 'checkbox';
  toggle.onchange = () => { helpers.visible = toggle.checked; render(); };
  let spans: Interval[] = [];
  let rate = 0;
  let direction:[number,number] = [0,1];
  let binding: Binding;
  const bars = new Map<string,HTMLElement>();
  function choose(level: Binding, name:string, duration:number) {
    binding = level;
    bars.clear();
    view.replaceChildren();
    const clip = role.clips.find(c=>c.name===name);
    spans = clip?.support ?? [];
    direction = clip?.travelAxis ?? [0,1];
    rate = (clip?.strideMeters ?? 0)/duration;
    const label = document.createElement('small');
    label.textContent = role.attachment
      ? role.attachment.item+' · '+role.attachment.socket : 'Grip unknown';
    const title = document.createElement('h2');
    title.textContent = 'Source · '+(clip?.source.clip ?? name);
    view.append(title,label);
    helpers.visible = !!spans.length && toggle.checked;
    function jump(text:string,time:number) {
      const button = document.createElement('button');
      button.textContent = text;
      button.onclick = () => seek(time);
      view.append(button);
      return button;
    }
    const strike = clip?.strike;
    const events = [
      ...Object.entries(clip?.markers ?? {}),
      ['Windup ends',strike?.windupEnd],['Blade contact',strike?.contactSeconds],
      ['Recovery',strike?.recoveryStart],['Hand contact',clip?.contact?.seconds],
      ['Seat contact',clip?.social?.seatedSeconds],['Stand',clip?.social?.standSeconds],
    ] as const;
    for (const [text,time] of events) {
      if (time!==undefined) {
        jump(text+' · '+time.toFixed(3)+' s',time);
      }
    }
    const note = document.createElement('small');
    note.textContent = 'Source markers · Game owns outcomes';
    if (!events.some(([,time])=>time!==undefined)) {
      note.textContent = 'Event timing unknown';
    }
    view.append(note);
    if (!spans.length || !clip?.strideMeters) {
      const empty = document.createElement('small');
      empty.textContent = 'Support unknown';
      view.append(empty);
      return;
    }
    const option = document.createElement('label');
    option.append(toggle,' Moving ground · '+clip.strideMeters.toFixed(3)+' m / cycle');
    view.append(option);
    for (const span of spans) {
      let bar = bars.get(span.point);
      if (!bar) {
        const row = document.createElement('div');
        row.className = 'sole';
        bar = document.createElement('div');
        row.append(span.point.replace('.',' ').toUpperCase(),bar);
        bars.set(span.point,bar);
        view.append(row);
      }
      const pieces = span.start>span.end ? [[span.start,duration],[0,span.end]] : [[span.start,span.end]];
      for (const [a,b] of pieces as [number,number][]) {
        if (b<=a) { continue; }
        const text = span.point+' · '+span.start.toFixed(3)+' → '+span.end.toFixed(3)+' s';
        const mark = document.createElement('button');
        mark.title = text;
        mark.setAttribute('aria-label',text);
        mark.style.left = 100*a/duration+'%';
        mark.style.width = 100*(b-a)/duration+'%';
        mark.onclick = () => seek(span.start);
        bar.append(mark);
      }
      if (!dots.has(span.point)) {
        const dot = new THREE.Mesh(new THREE.SphereGeometry(.023,10,8),
          new THREE.MeshBasicMaterial({color:span.point.startsWith('l')?0xf9bc69:0x72efd0,depthTest:false}));
        dot.renderOrder = 8;
        dots.set(span.point,dot);
        helpers.add(dot);
      }
    }
    const worst = maximumDrift(spans,duration,clip.strideMeters,(key,t)=>{
      level.sample(t);
      const p = level.points.get(key);
      return p?.bone.localToWorld(p.offset.clone());
    },direction);
    if (worst) {
      jump('Peak drift · '+(worst.distance*100).toFixed(1)+' cm · '+worst.point,worst.time);
    } else {
      view.append('Drift unknown');
    }
  }
  function update(t:number, duration:number) {
    if (!spans.length) { return; }
    grid.position.set(-direction[0]*(t*rate%0.2),0,-direction[1]*(t*rate%0.2));
    for (const [key,dot] of dots) {
      const p = binding.points.get(key);
      dot.visible = !!p && spans.some(s=>s.point===key && contains(s,t));
      if (dot.visible && p) {
        dot.position.copy(p.bone.localToWorld(p.offset.clone()));
      }
      const bar = bars.get(key);
      bar?.style.setProperty('--playhead',100*t/duration+'%');
      bar?.parentElement?.classList.toggle('planted',dot.visible);
    }
  }
  return {choose,update,
    visible(active:boolean) { helpers.visible = active && !!spans.length && toggle.checked; },
    dispose() {
      helpers.removeFromParent();
      grid.dispose();
      for (const dot of dots.values()) {
        dot.geometry.dispose();
        for (const material of [dot.material].flat()) { material.dispose(); }
      }
    }};
}
