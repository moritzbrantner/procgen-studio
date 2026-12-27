import * as THREE from 'three';
import type { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {deck,rise,surfaces,type Ground} from './surface.ts';
import { residentRig, type Role } from './rig.ts';
import { frame, type Point, type Trace } from './trace.ts';

type Stage = {
  scene: THREE.Scene; renderer: THREE.WebGLRenderer; camera: THREE.PerspectiveCamera;
  controls: OrbitControls; render: () => void;
  setView: (draw?: () => void) => void;
};

function line(points: THREE.Vector3[], color: number) {
  return new THREE.Line(new THREE.BufferGeometry().setFromPoints(points),
    new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true }));
}

function ring(radius: number, color: number) {
  const mesh = new THREE.Mesh(new THREE.RingGeometry(radius*.76,radius,48),
    new THREE.MeshBasicMaterial({color, side: THREE.DoubleSide}));
  mesh.rotation.x = -Math.PI/2;
  return mesh;
}

function targets(canvas: HTMLCanvasElement, stage: Stage, marker: THREE.Object3D,
  split: () => boolean, change: (point: Point, commit: boolean) => void) {
  const ray = new THREE.Raycaster();
  const floor = new THREE.Plane(new THREE.Vector3(0,1,0),0);
  let pointer: number | undefined;
  let side = 0;
  function hit(event: PointerEvent) {
    const rect = canvas.getBoundingClientRect();
    const width = rect.width/(split() ? 2 : 1);
    const camera = stage.camera.clone();
    camera.aspect = width/rect.height;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    ray.setFromCamera(new THREE.Vector2(2*((event.clientX-rect.left)/width-side)-1,
      1-2*(event.clientY-rect.top)/rect.height),camera);
    return ray.ray.intersectPlane(floor,new THREE.Vector3());
  }
  function down(event: PointerEvent) {
    if (!marker.visible || !marker.parent?.visible || event.button!==0 || pointer!==undefined) return;
    const rect = canvas.getBoundingClientRect();
    side = split() && event.clientX>rect.left+rect.width/2 ? 1 : 0;
    const p = hit(event);
    if (!p || p.distanceTo(marker.position)>.35) return;
    pointer = event.pointerId;
    canvas.setPointerCapture(pointer);
    event.stopImmediatePropagation();
  }
  function move(event: PointerEvent) {
    if (event.pointerId!==pointer) return;
    event.stopImmediatePropagation();
    const point = hit(event);
    const commit = event.type!=='pointermove';
    if (commit) {
      pointer = undefined;
    }
    if (point && Math.max(Math.abs(point.x),Math.abs(point.z))<=50) {
      change(point,commit);
    }
  }
  const abort = new AbortController();
  const options = {capture:true,signal:abort.signal};
  canvas.addEventListener('pointerdown',down,options);
  for (const type of ['pointermove','pointerup','pointercancel'] as const) {
    canvas.addEventListener(type,move,options);
  }
  return () => abort.abort();
}

export function preview(stage: Stage, source: THREE.Object3D, clips: THREE.AnimationClip[], role: Role | undefined,
  move: (point: Point, commit: boolean) => void, disposeScene: (scene: THREE.Object3D) => void) {
  const {scene,renderer,controls,camera} = stage;
  const canvas = renderer.domElement;
  const host = canvas.parentElement!;
  const eye = camera.position.clone(), focus = controls.target.clone();
  const labels = ['A','B'].map((name,i)=>{
    const label = document.createElement('span');
    label.className = 'view-label side-'+i;
    label.textContent = name;
    host.append(label);
    return label;
  });
  const rigPair = (model: THREE.Object3D, animations: THREE.AnimationClip[]) =>
    [residentRig(model,animations,role),residentRig(model,animations,role)];
  let rigs = rigPair(source,clips);
  const helpers = new THREE.Group();
  // Short independent lines stay visible when the orbit camera clips the near side.
  const segments: number[] = [];
  for (let x=-8; x<8; x++) {
    for (let z=-8; z<8; z++) {
      segments.push(x,0,z, x+1,0,z, x,0,z, x,0,z+1);
    }
  }
  const lattice = new THREE.BufferGeometry();
  lattice.setAttribute('position',new THREE.Float32BufferAttribute(segments,3));
  const grid = new THREE.LineSegments(lattice,new THREE.LineBasicMaterial({color:0x566967}));
  const axes = new THREE.AxesHelper(1);
  axes.position.y = .005;
  const marker = ring(.23,0xffbd66);
  const foot = ring(.31,0xb3d4c7);
  const path = line([],0xf4c172);
  const trails = [line([],0xf2bc76),line([],0x65f5da)];
  for (const trail of trails) {
    trail.geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(46*3),3));
    trail.frustumCulled = false;
  }
  const dot = new THREE.Mesh(new THREE.SphereGeometry(.034,12,8),new THREE.MeshBasicMaterial({
    color:0xffe6ae,depthTest:false,transparent:true,
  }));
  helpers.add(grid,axes,marker,foot,path,dot,...trails);
  scene.add(helpers,...rigs.map(r=>r.actor));
  source.visible = false;
  let approach = 1;
  let district: THREE.Object3D | undefined;
  let split = false;
  let enhanced = false;
  let ground:Ground = 'Level';
  const tiers = new THREE.Group();
  for (let i=0;i<6;i++) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(16,rise,.4),
      new THREE.MeshStandardMaterial({color:i%2 ? 0x61716d : 0x526561}));
    mesh.position.set(0,(i-.5)*rise,.2+i*.4);
    tiers.add(mesh);
  }
  helpers.add(tiers);
  let selected = '';
  // Keep the most recent display samples while recording. Final results use fixed 60 Hz samples.
  const history: {time: number; point: THREE.Vector3}[][] = [[],[]];
  let previous: Point = {x:0,z:0};
  const cameraForView = camera.clone();
  function draw() {
    const size = renderer.getSize(new THREE.Vector2());
    const count = split ? 2 : 1;
    cameraForView.copy(camera);
    cameraForView.aspect = size.x / count / size.y;
    cameraForView.updateProjectionMatrix();
    renderer.setScissorTest(true);
    try {
      for (let i=0; i<count; i++) {
        const left = Math.round(i*size.x/count);
        const width = Math.round((i+1)*size.x/count)-left;
        renderer.setViewport(left,0,width,size.y);
        renderer.setScissor(left,0,width,size.y);
        for (const [j,rig] of rigs.entries()) {
          rig.actor.visible = i===j;
          trails[j]!.visible = i===j;
        }
        const point = rigs[i]!.position(selected);
        dot.visible = !!point;
        if (point) dot.position.copy(point);
        renderer.render(scene,cameraForView);
      }
    } finally {
      renderer.setScissorTest(false);
      renderer.setViewport(0,0,size.x,size.y);
    }
  }
  stage.setView(draw);
  let platform = deck(ground,0);
  const stopDragging = targets(canvas,stage,marker,()=>split,(point,commit)=>{
    move(platform.local(new THREE.Vector3(point.x,0,point.z)),commit);
  });
  function fit() {
    controls.target.set(previous.x,.91,previous.z);
    camera.position.copy(controls.target).add(district ? new THREE.Vector3(.2,.7,3.8*approach) : new THREE.Vector3(1.65,1.68,4.35));
    controls.update();
    draw();
  }
  function environment(next?: THREE.Object3D, points: THREE.Vector3[] = []) {
    if (district) {
      district.removeFromParent();
      disposeScene(district);
    }
    district = next;
    if (next) {
      scene.add(next);
      approach = Math.sign(points[0]!.z - points.at(-1)!.z) || 1;
    }
    grid.visible = axes.visible = marker.visible = !next;
    path.geometry.dispose();
    path.geometry = new THREE.BufferGeometry().setFromPoints(points);
  }
  function sample(trace: Trace,time: number,fades: number[],probe: string,overlay: boolean,
    destination: Point, recordings: (ReturnType<typeof rigs[number]['measure']>)[]) {
    if (selected!==probe || recordings.length) {
      for (const samples of history) samples.length = 0;
    }
    selected = probe;
    split = fades.length===2;
    helpers.visible = overlay;
    platform = deck(ground,time);
    const floor = surfaces[ground];
    const goal = platform.world(new THREE.Vector3(destination.x,floor(destination.x,destination.z,time)?.height ?? 0,destination.z));
    marker.position.copy(goal);
    marker.position.y+=.018;
    const index = Math.floor(time/frame + 1e-8);
    const results = fades.map((fade,i)=>{
      const rig = rigs[i]!;
      const point = rig.sample(trace,time,fade);
      if (i===0) {
        const offset = new THREE.Vector3(point.x-previous.x,0,point.z-previous.z);
        controls.target.add(offset);
        camera.position.add(offset);
        camera.updateMatrixWorld();
        previous = point;
        grid.position.copy(platform.world(new THREE.Vector3(Math.round(platform.local(rig.actor.position.clone()).x),0,0)));
        grid.rotation.y = axes.rotation.y = platform.yaw;
        axes.position.x = platform.x;
        foot.position.set(point.x,rig.actor.position.y+.012,point.z);
      }
      const measured = recordings[i];
      const trail = trails[i]!;
      const start = Math.max(0,index-45);
      const buffer = trail.geometry.getAttribute('position');
      const current = rig.position(probe);
      let speed: number | undefined;
      let length = 0;
      if (measured) {
        for (let j=start; j<=index && j<measured.path.length; j++) {
          const p = measured.path[j]!;
          buffer.setXYZ(length++,p.x,p.y,p.z);
        }
        const before = measured.path[index-1], after = measured.path[index];
        if (before && after) speed = after.distanceTo(before)/frame;
      } else if (current && !recordings.length) {
        const samples = history[i]!;
        const last = samples.at(-1);
        if (last && time > last.time) speed = current.distanceTo(last.point)/(time-last.time);
        if (!last || time > last.time) samples.push({time,point:current});
        while (samples.length>46 || samples[0]!.time<time-.75) samples.shift();
        for (const {point:p} of samples) buffer.setXYZ(length++,p.x,p.y,p.z);
      }
      buffer.needsUpdate = true;
      trail.geometry.setDrawRange(0,length);
      const label = labels[i]!;
      label.hidden = !overlay;
      const strategy = fade ? Math.round(fade*1000)+' ms fade' : 'Cut';
      const stepping = enhanced && i===fades.length-1;
      label.textContent = (i ? 'B' : 'A')+'  ·  '+(stepping ? 'Fitted' : strategy);
      if (stepping) {
        label.textContent += ' · '+point.mix.map(m=>m.name).join(' + ');
        if (point.support.length) { label.textContent += ' · '+point.support.join(' / '); }
      }
      const distance = current?.distanceTo(goal);
      return { speed, distance, current, point };
    });
    if (!split) labels[1]!.hidden = true;
    draw();
    return results;
  }
  return {
    fit, environment, sample,
    movement(enabled:boolean,count:number,floor:Ground) {
      ground = floor;
      tiers.visible = floor==='Steps';
      for (let i=0;i<segments.length;i+=3) {
        const x = segments[i]!, z = segments[i+2]!;
        const vertex = grid.geometry.getAttribute('position');
        const edge = floor==='Ledge' ? Math.min(z,1.3) : z;
        vertex.setXYZ(i/3,x,surfaces[floor](x,edge,0)?.height ?? 0,edge);
      }
      grid.geometry.getAttribute('position').needsUpdate = true;
      grid.visible = !district && !tiers.visible;
      enhanced = enabled;
      for (const [i,rig] of rigs.entries()) { rig.fit(enabled && i===count-1,floor); }
    },
    get points() { return rigs[0]!.points; },
    measure(trace: Trace, duration: number, fades: number[], probe: string) {
      return fades.map((fade,i)=>rigs[i]!.measure(trace,duration,fade,probe));
    },
    replace(root: THREE.Object3D, animations: THREE.AnimationClip[]) {
      const replacement = rigPair(root,animations);
      for (const rig of rigs) rig.dispose();
      rigs = replacement;
      source = root;
      source.visible = false;
      scene.add(...rigs.map(r=>r.actor));
    },
    dispose() {
      stopDragging();
      stage.setView();
      for (const label of labels) label.remove();
      for (const rig of rigs) rig.dispose();
      environment();
      helpers.removeFromParent();
      disposeScene(helpers);
      source.visible = true;
      camera.position.copy(eye);
      controls.target.copy(focus);
      controls.update();
      stage.render();
    },
  };
}
