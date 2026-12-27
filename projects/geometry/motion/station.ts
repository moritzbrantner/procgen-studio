import {fitting,type BoundAction,type Fixture} from './contact.ts';
import type {Object3D,Scene} from 'three';

type Options = {
  stage:{scene:Scene};
  fixture:(part:string,surface?:string)=>Promise<Fixture>;
  release:(root:Object3D)=>void;
};
type Player = {select:(duration:number)=>void;currentTime:()=>number; seek:(seconds:number)=>void};
type Level = {root:Object3D; sample:(t:number)=>void; idle:()=>void};

export function station(panel:HTMLElement,options:Options,role:{attachment?:{item:string};height:number},
  controls:Player) {
  const block = panel.querySelector<HTMLElement>('.station')!;
  const field = (name:string) => block.querySelector<HTMLInputElement>('.'+name)!;
  const enable = field('use'), height = field('height'), shift = field('shift');
  const status = block.querySelector('output')!;
  const knobs = block.querySelector<HTMLElement>('.knobs')!;
  const cancel = field('cancel'), moving = field('moving'), blocked = field('blocked');
  let action:BoundAction|undefined, fixture:Fixture|undefined;
  let revision = 0, duration = 0;
  let solver:ReturnType<typeof fitting>|undefined;
  function attach(level:Level) {
    solver?.restore();
    solver = fitting(level.root,role.attachment?.item ?? '',role.height,level.sample,level.idle);
  }
  function release() {
    revision++;
    solver?.restore();
    if (fixture) {
      fixture.root.removeFromParent();
      options.release(fixture.root);
      fixture = undefined;
    }
    knobs.hidden = true;
    status.value = '';
  }
  function choose(level:Level,clip:BoundAction|undefined,seconds:number) {
    release();
    solver = undefined;
    duration = seconds;
    block.hidden = !clip?.binding;
    enable.checked = false;
    action = clip;
    if (clip?.binding) attach(level);
  }
  function draw(t:number) {
    if (!fixture || !action || !solver) return false;
    height.parentElement!.firstChild!.textContent = 'Height '+height.value+' cm ';
    shift.parentElement!.firstChild!.textContent = 'Offset '+shift.value+' cm ';
    status.value = solver.sampleAt(action,fixture,t,{
      height:height.valueAsNumber/100,shift:shift.valueAsNumber/100,
      blocked:blocked.checked,cancel:cancel.checked,moving:moving.checked,
    });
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
      const loaded = await options.fixture(part,surface);
      if (current!==revision) { options.release(loaded.root); return; }
      fixture = loaded;
      options.stage.scene.add(loaded.root);
      const table = operation==='place';
      cancel.parentElement!.hidden = !table;
      height.min = table?'75':'40';
      height.max = table?'85':'50';
      height.value = String(Math.round(loaded.surface.max.y*100));
      shift.value = '0';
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
  knobs.oninput = () => controls.seek(controls.currentTime());
  return {choose,draw,release,attach,restore:()=>solver?.restore(),visible(show:boolean){
    if (fixture) fixture.root.visible = show;
  }};
}
