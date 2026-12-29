import {chairTrip,route,type Clip} from './chair.ts';
import {fitting,type Rest,type BoundAction,type Fixture} from './contact.ts';
import type {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import type {AnimationClip,Camera,Object3D,Scene} from 'three';

type Options = {
  stage:{scene:Scene;camera:Camera;controls:OrbitControls};
  fixture:(part:string,surface?:string,operation?:string)=>Promise<Fixture>;
  release:(root:Object3D)=>void;
};
type Player = {select:(duration:number)=>void;currentTime:()=>number; seek:(seconds:number)=>void};
type Level = {root:Object3D; clips:Map<string,AnimationClip>; clear:()=>void; sample:(t:number)=>void; idle:()=>void};
const isBound = (clip:Clip):clip is BoundAction & Clip => clip.binding!==undefined;

export function station(panel:HTMLElement,options:Options,role:{attachment?:{item:string;rest?:Rest};height:number;clips:Clip[]},
  controls:Player) {
  const block = panel.querySelector<HTMLElement>('.station')!;
  const field = (name:string) => block.querySelector<HTMLInputElement>('.'+name)!;
  const enable = field('use'), height = field('height'), shift = field('shift');
  const status = block.querySelector('output')!;
  const knobs = block.querySelector<HTMLElement>('.knobs')!;
  const cancel = field('cancel'), moving = field('moving'), blocked = field('blocked');
  const mirror=field('mirror');
  const full = field('trip'), interrupt = field('interrupt'), blockedExit = field('blocked-exit');
  let plan:ReturnType<typeof route>, trip:ReturnType<typeof chairTrip>|undefined;
  let binding:Level;
  function restore() {
    trip?.dispose();
    trip=undefined;
    solver?.restore();
  }
  let action:(BoundAction & Clip)|undefined, fixture:Fixture|undefined;
  let restoreCamera:(()=>void)|undefined;
  let revision = 0, duration = 0;
  let solver:ReturnType<typeof fitting>|undefined;
  function attach(level:Level) {
    restore();
    binding=level;
    solver = fitting(level.root,role.attachment?.item ?? '',role.height,level.sample,level.idle);
  }
  function release() {
    revision++;
    restore();
    restoreCamera?.();
    restoreCamera=undefined;
    if (fixture) {
      fixture.root.removeFromParent();
      options.release(fixture.root);
      fixture = undefined;
    }
    knobs.hidden = true;
    status.value = '';
  }
  function choose(level:Level,clip:Clip|undefined,seconds:number) {
    release();
    solver = undefined;
    duration = seconds;
    block.hidden = !clip?.binding;
    enable.checked = false;
    action = clip && isBound(clip) ? clip : undefined;
    plan = clip && route(role.clips,clip);
    full.parentElement!.hidden=!plan;
    full.checked=false;
    if (clip?.binding) attach(level);
  }
  function draw(t:number) {
    if (!fixture || !action || !solver) return false;
    height.parentElement!.firstChild!.textContent = 'Height '+height.value+' cm ';
    shift.parentElement!.firstChild!.textContent = 'Offset '+shift.value+' cm ';
    const settings = {
      height:height.valueAsNumber/100,shift:shift.valueAsNumber/100,
      blocked:blocked.checked,cancel:cancel.checked,moving:moving.checked,mirror:mirror.checked,
    };
    if (full.checked && plan) {
      if (!trip) {
        solver.restore();
        binding.clear();
        trip=chairTrip(binding.root,binding.clips,role.height,plan,role.attachment);
      }
      status.value=trip.draw(fixture,t,{...settings,interrupt:interrupt.checked,blockedExit:blockedExit.checked});
    } else {
      status.value=solver.sampleAt(action,fixture,t,settings);
    }
    return true;
  }
  enable.onchange = async()=>{
    const time = controls.currentTime();
    release();
    if (!enable.checked || !action) {
      controls.select(duration);
      controls.seek(Math.min(duration,time));
      return;
    }
    const current = revision, {part,surface,operation,marker} = action.binding;
    status.value = 'Loading '+part+'…';
    try {
      const loaded = await options.fixture(part,surface,operation);
      if (current!==revision) { options.release(loaded.root); return; }
      fixture = loaded;
      options.stage.scene.add(loaded.root);
      const table = operation==='place', door = operation==='push';
      if (door) {
        const {camera,controls:orbit} = options.stage;
        const eye=camera.position.clone(),focus=orbit.target.clone();
        restoreCamera=()=>{
          camera.position.copy(eye);
          orbit.target.copy(focus);
          orbit.update();
        };
        // The default front view puts the door between the viewer and the hand.
        camera.position.set(1.95,1.52,-.72);
        orbit.target.set(.05,1.16,.22);
        orbit.update();
      }
      mirror.checked=false;
      mirror.parentElement!.hidden=!door;
      height.parentElement!.hidden=moving.parentElement!.hidden=door;
      cancel.parentElement!.hidden = !table;
      height.min = table?'75':'40';
      height.max = table?'85':'50';
      height.value = String(Math.round(loaded.surface.max.y*100));
      shift.value = '0';
      full.checked = interrupt.checked = blockedExit.checked = false;
      interrupt.parentElement!.hidden = blockedExit.parentElement!.hidden = true;
      cancel.checked = moving.checked = blocked.checked = false;
      knobs.hidden = false;
      const event = marker && action.markers?.[marker];
      controls.select(table && event ? event*4 : duration);
      controls.seek(time);
    } catch (error) {
      if (current!==revision) return;
      release();
      enable.checked = false;
      status.value = String(error);
    }
  };
  knobs.oninput = event => {
    if (event.target===full && plan) {
      restore();
      interrupt.parentElement!.hidden = blockedExit.parentElement!.hidden = !full.checked;
      controls.select(full.checked ? plan.duration : duration);
      controls.seek(0);
    } else controls.seek(controls.currentTime());
  };
  return {choose,draw,release,attach,restore,visible(show:boolean){
    if (fixture) fixture.root.visible = show;
  }};
}
