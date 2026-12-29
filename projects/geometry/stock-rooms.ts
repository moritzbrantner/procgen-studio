import * as THREE from 'three';
import { find, type ModelStage } from '../../src/model-viewer/stage.ts';
import type { Assembly, ChangedGeometry, Item } from './workshop.ts';

// Inspection is local to the model. The same path is swept by the Rapier check.
// The camera stays inside a single floor while inspecting its connecting portal.
export function roomControls(part: Item, stage: Pick<ModelStage, 'camera' | 'controls' | 'renderer' | 'render'>, fit: () => void) {
  const toolbar = find('#rooms'), { path = [], min, max } = part;
  toolbar.replaceChildren();
  toolbar.hidden = !path.length;
  stage.renderer.clippingPlanes = [];
  if (!path.length) return;
  const { camera, controls, renderer, render } = stage;
  const floors = [...new Set(path.map(p => p[1]).filter(h => Number.isInteger(h/3)))].sort((a,b) => a-b);
  const section = document.createElement('select');
  section.setAttribute('aria-label','Storey section');
  section.add(new Option('Whole house','all'));
  for (const height of floors) section.add(new Option(height<0 ? 'Cellar' : height===0 ? 'Ground floor' : 'Floor '+(1+height/3),String(height)));
  const back = document.createElement('button'), next = document.createElement('button');
  back.textContent = 'Previous stop';
  next.textContent = 'Enter';
  const position = document.createElement('output');
  let stop = -1;
  const face = (eye: THREE.Vector3,target: THREE.Vector3) => {
    camera.position.copy(eye);
    controls.target.copy(target);
    camera.lookAt(target);
    controls.update();
    render();
  };
  function sectionView() {
    stop = -1;
    next.textContent = 'Enter';
    position.value = '';
    back.dataset.route = 'first';
    back.disabled = true;
    renderer.clippingPlanes = [];
    if (section.value === 'all' || !min || !max) return fit();
    const y = Number(section.value);
    renderer.clippingPlanes = [new THREE.Plane(new THREE.Vector3(0,-1,0), y+1.35),
      new THREE.Plane(new THREE.Vector3(0,1,0), .18-y)];
    const x = (min[0]+max[0])/2;
    const distance = Math.max(7,(max[0]-min[0])/camera.aspect*1.6);
    face(new THREE.Vector3(x+1.1,y+distance,3),new THREE.Vector3(x,y,0));
  }
  function visit(index: number) {
    const place = path[index];
    if (!place) return sectionView();
    section.value = 'all';
    renderer.clippingPlanes = [];
    stop = index;
    next.textContent = stop===path.length-1 ? 'Leave' : 'Next stop';
    back.dataset.route = stop===0 ? 'first' : 'previous';
    back.disabled = stop===0;
    const [x,y,z] = place;
    const eye = new THREE.Vector3(x,y+1.57,z);
    const [a,b,c] = path[stop+1] ?? [x,y,z+1];
    const target = new THREE.Vector3(a,b+1.39,c);
    const direction = target.sub(eye).normalize();
    direction.y = Math.min(.38,Math.max(-.55,direction.y));
    face(eye,eye.clone().add(direction));
    position.value = (stop+1)+' / '+path.length;
  }
  section.onchange = sectionView;
  back.disabled = true;
  next.dataset.route = 'next';
  back.dataset.route = 'first';
  back.onclick = () => visit(stop-1);
  next.onclick = () => visit(stop+1);
  toolbar.append(section,back,next,position);
  if (part.stops) {
    const aside = find('#itinerary');
    const heading = document.createElement('h2'), intro = document.createElement('p');
    heading.textContent = 'Walk the waterfront';
    intro.textContent = part.buildings.length+' buildings · '+part.length.toFixed(1)+' m of canal. Jump to an entrance or cross the bridge. Use Next stop to continue.';
    aside.replaceChildren(heading,intro);
    for (const stop of part.stops) {
      const button = document.createElement('button');
      button.textContent = stop.key==='bridge' ? 'Cross bridge' :
        (stop.row?'South':'North')+' '+(stop.col+1)+' · '+stop.key.replace('-inside','');
      button.onclick = () => visit(stop.index);
      aside.append(button);
    }
    const note = document.createElement('p');
    note.textContent = 'This view uses the packaged meshes and finishes. Select an assembly to edit its profile or move panels.';
    aside.append(note);
    section.hidden = true;
  }
  find('#fit').onclick = () => { section.value = 'all'; sectionView(); };
}

// Vertex bindings refer to the full-detail primitives, before the user enables
// a density overlay. Move from a saved rest value to avoid drift on repeated use.
export function slidingPanels(part: Pick<Assembly, 'sliders'>, root: THREE.Object3D, helpers: ReadonlyMap<string, THREE.Box3Helper>,
  render: (changed: ChangedGeometry) => void) {
  const toolbar = find('#rooms');
  if (!part.sliders?.length) return;
  const meshes: THREE.Mesh[] = [];
  root.traverse(node => { if (node instanceof THREE.Mesh) meshes.push(node); });
  for (const kind of ['door','shutter'] as const) {
    const panels = part.sliders.filter(item => item.kind === kind);
    const [first] = panels;
    if (!first) continue;
    const rest = panels.map(panel => ({ panel, groups: panel.groups.map(group => {
      const geometry = meshes[group.primitive]?.geometry;
      if (!geometry) throw new Error('A sliding panel names a missing primitive');
      const pos = geometry.getAttribute('position');
      const vertices = group.vertices.map((index): [number, THREE.Vector3] => [index, new THREE.Vector3().fromBufferAttribute(pos,index)]);
      return { geometry,pos,vertices };
    }) }));
    const button = document.createElement('button');
    let moved = false;
    const caption = () => {
      const closed = moved !== first.closed;
      button.textContent = (closed ? 'Open ' : 'Close ') + kind + 's';
    };
    button.onclick = () => {
      const changed = new Set<THREE.BufferGeometry>();
      moved = !moved;
      for (const { panel, groups } of rest) {
        const shift = new THREE.Vector3(...panel.travel).multiplyScalar(Number(moved));
        for (const {geometry,pos,vertices} of groups) {
          for (const [i,v] of vertices) pos.setXYZ(i,v.x+shift.x,v.y+shift.y,v.z+shift.z);
          changed.add(geometry);
          pos.needsUpdate = true;
          geometry.computeBoundingSphere();
          geometry.computeBoundingBox();
        }
        const contact = helpers.get(panel.contact);
        if (contact) {
          contact.box.min.fromArray(panel.min).add(shift);
          contact.box.max.fromArray(panel.max).add(shift);
        }
      }
      if (kind === 'door') {
        for (const item of toolbar.querySelectorAll<HTMLButtonElement>('[data-route]')) item.disabled = moved || item.dataset.route === 'first';
      }
      caption();
      render(changed);
    };
    caption();
    toolbar.append(button);
  }
}
