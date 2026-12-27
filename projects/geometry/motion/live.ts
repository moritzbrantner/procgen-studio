import * as THREE from 'three';
import { Playhead } from '../stock-playback.ts';
import {grounds} from './surface.ts';
import { preview } from './stage.ts';
import type { Role } from './rig.ts';
import { clips, compile, entrance, example, frame, maxSeconds, pose, readTake,
  type Action, type Point, type Route, type Take } from './trace.ts';

type Options = {
  stage: Parameters<typeof preview>[0];
  routes: Route[];
  load: (route: Route) => Promise<THREE.Object3D>;
  release: (scene: THREE.Object3D) => void;
  save: (name: string, file: Blob) => void;
};

function template(id: string) {
  const element = document.querySelector<HTMLTemplateElement>('#'+id)!;
  return element.content.firstElementChild!.cloneNode(true) as HTMLElement;
}

export function liveMotion(aside: HTMLElement, part: {key: string; role?: Role}, root: THREE.Object3D,
  animations: THREE.AnimationClip[], options: Options, close: () => void) {
  const panel = template('live-controls'), deck = template('take-controls');
  const field = (name: string) => panel.querySelector<HTMLInputElement>('.'+name)!;
  const select = (name: string) => panel.querySelector<HTMLSelectElement>('.'+name)!;
  const ground = select('ground'), probe = select('probe'), baseline = select('baseline');
  const split = field('split'), overlay = field('overlay'), fade = field('fade');
  const fitted = field('fitted');
  const surface = select('surface');
  for (const name of grounds) { surface.add(new Option(name,name)); }
  fitted.disabled = !part.role?.clips.find(c=>c.name===clips.walk)?.strideMeters;
  const readings = panel.querySelector<HTMLElement>('.readings')!;
  const record = panel.querySelector<HTMLButtonElement>('.record')!;
  const status = deck.querySelector<HTMLElement>('.take-state')!;
  const hold = deck.querySelector<HTMLButtonElement>('.hold')!;
  const timeline = deck.querySelector<HTMLInputElement>('.timeline')!;
  const stamp = deck.querySelector<HTMLInputElement>('.stamp')!;
  const list = deck.querySelector<HTMLElement>('.cues')!;
  const [x,z,speed,facing] = Array.from(panel.querySelectorAll<HTMLInputElement>('.steer input')) as
    [HTMLInputElement,HTMLInputElement,HTMLInputElement,HTMLInputElement];
  const {stage, routes, release} = options;
  const role = part.role;
  const nominal = role?.clips.find(c => c.name===clips.walk)?.groundSpeedMetersPerSecond;
  speed.value = String(nominal ?? 1);
  panel.querySelector('small.role')!.textContent = role
    ? role.body+' · '+(role.attachment?.item ?? 'No prop')+' · '+(nominal ?? 'Unknown')+' m/s source gait'
    : 'Raw GLB · Source gait unavailable';
  const world = preview(stage,root,animations,role,drag,release);
  for (const [key,point] of world.points) {
    probe.add(new Option(point.label,key));
    if (point.node.userData.role==='hit') probe.value = key;
  }
  if (!world.points.get(probe.value)?.node.userData.role) probe.value = 'hand_r';
  if (!Array.from(probe.options).some(o=>o.text==='Guide · blade tip')) {
    probe.value = 'hand_r';
    probe.add(new Option('Guide · blade tip (unavailable)','missing'));
  }
  const clock = new Playhead();
  let take = example(speed.valueAsNumber), trace = compile(take);
  let mode: 'paused' | 'recording' | 'replaying' = 'paused';
  let request: number | undefined, revision = 0;
  let activeRoute: Route | undefined;
  let editingTarget = false;
  let recordings: ReturnType<typeof world.measure> = [];
  let fades: number[] = [];
  const fit = document.getElementById('fit')!;
  const rawFit = fit.onclick;
  fit.onclick = world.fit;
  const instructions = document.getElementById('stats')!;

  aside.append(panel);
  document.getElementById('stage')!.after(deck);

  let targetPoint = { x: 0, z: 0 };
  function setTarget(point: Point) {
    targetPoint = {x:point.x,z:point.z};
    x.value = String(point.x);
    z.value = String(point.z);
  }
  function updateCues() {
    list.replaceChildren();
    for (const cue of take.cues) {
      const button = document.createElement('button');
      button.textContent = cue.at.toFixed(2)+' s · '+cue.action;
      button.onclick = () => seek(cue.at);
      list.append(button);
    }
    list.scrollLeft = list.scrollWidth;
  }
  function refresh() {
    const ms = (fade.validity.valid ? fade.valueAsNumber : 200)/1000;
    const pair = baseline.value==='cut' ? [0,ms] : [ms,0];
    fades = split.checked ? pair : pair.slice(0,1);
    if (fitted.checked) { fades[fades.length-1] = ms; }
    panel.querySelector<HTMLElement>('.surface-row')!.hidden = !fitted.checked || !!activeRoute;
    const floor = fitted.checked && !activeRoute ? grounds[surface.selectedIndex]! : 'Level';
    world.movement(fitted.checked,fades.length,floor);
    recordings = mode==='recording' ? [] : world.measure(trace,take.duration,fades,probe.value);
    readings.replaceChildren();
    for (const i of fades.keys()) {
      const entry = document.createElement('button');
      const report = recordings[i];
      entry.disabled = !report;
      if (report) {
        const ready = report.guardBlendSeconds;
        const guard = ready===undefined ? '—' : Math.round(1000*ready)+' ms';
        const first = report.guardStep===undefined ? '' : ' · '+(report.guardStep*100).toFixed(1)+' cm first step';
        entry.textContent = (i?'B':'A')+' · Peak step '+(report.peak*100).toFixed(1)+' cm @ '+(report.worst*frame).toFixed(3)+' s\nGuard blend '+guard+first;
        if (report.contacts.length) {
          const motion = report.peakDrift===undefined ? 'Unknown drift' : (report.peakDrift*100).toFixed(1)+' cm drift';
          entry.textContent += '\n'+motion+' · '+(report.path.length-report.markedFrames)+' frames unmarked';
        }
        entry.title = 'Jump to worst frame';
        entry.onclick = () => seek(report.worst*frame);
      } else {
        entry.textContent = mode==='recording' ? 'Finish to measure the take' : 'Tracked point unavailable';
      }
      readings.append(entry);
    }
    updateCues();
    draw();
  }
  function draw() {
    const t = Math.min(clock.at(performance.now()),mode==='recording'?maxSeconds:take.duration);
    const state = pose(trace,t);
    const target = mode==='recording' || editingTarget ? targetPoint : state.cue;
    if (mode!=='recording' && !editingTarget && take.cues.length) {
      setTarget(target);
      speed.value = String(state.index ? state.cue.speed : take.cues[0]!.speed);
      facing.value = state.cue.facing===null ? '' : String(state.cue.facing);
    }
    const results = world.sample(trace,t,fades,probe.value,overlay.checked,target,recordings);
    const point = results[0]!.current;
    const distance = results[0]!.distance;
    const speeds = results.map(row=>row.speed===undefined ? '—' : row.speed.toFixed(2)).join(' / ');
    const targetText = overlay.checked && !activeRoute && distance!==undefined ? distance.toFixed(2)+' m' : 'unavailable';
    instructions.hidden = false;
    instructions.textContent = point
      ? 'XYZ '+point.toArray().map(n=>n.toFixed(2)).join(', ')+' m · '+speeds+' m/s · Target '+targetText
      : 'Tracked point unavailable';
    const duration = mode==='recording' ? maxSeconds : take.duration;
    timeline.max = stamp.max = String(duration);
    timeline.value = String(t);
    if (document.activeElement!==stamp) stamp.value = String(Number(t.toFixed(6)));
    status.textContent = mode+' · '+t.toFixed(2)+' / '+duration.toFixed(2)+' s';
    for (const [i,button] of Array.from(list.children).entries()) {
      button.setAttribute('aria-pressed',String(i===state.index-1));
    }
    hold.textContent = mode==='paused' ? 'Resume' : 'Pause';
    record.textContent = mode==='recording' ? 'Finish' : 'Record';
    record.setAttribute('aria-pressed',String(mode==='recording'));
  }
  function pause() {
    if (request!==undefined) cancelAnimationFrame(request);
    request = undefined;
    clock.pause(performance.now());
    const recording = mode==='recording';
    mode = 'paused';
    if (recording) {
      take.duration = Math.max(frame,Math.min(maxSeconds,clock.at(0)));
    }
    clock.seek(Math.min(clock.at(0),take.duration));
    if (recording) { editingTarget = false; refresh(); }
    else draw();
  }
  function tick() {
    if (clock.at(performance.now()) >= (mode==='recording' ? maxSeconds : take.duration)) {
      pause();
      return;
    }
    draw();
    request = requestAnimationFrame(tick);
  }
  function run(next: 'recording' | 'replaying') {
    mode = next;
    clock.play(performance.now());
    if (request===undefined) request = requestAnimationFrame(tick);
    draw();
  }
  function seek(t: number) {
    if (mode!=='paused') pause();
    editingTarget = false;
    clock.seek(Math.min(take.duration,Math.max(0,t)));
    draw();
  }
  function reset(next: Take, at = 0) {
    if (request!==undefined) cancelAnimationFrame(request);
    request = undefined;
    clock.seek(at);
    mode = 'paused';
    take = next;
    trace = compile(take);
    editingTarget = !take.cues.length;
    setTarget(take.cues[0] ?? {x:.85,z:.55});
    refresh();
    world.fit();
  }
  function act(action: Action) {
    const at = Math.min(maxSeconds,clock.at(performance.now()));
    if (at>=maxSeconds) return;
    if (take.cues.length>=512) {
      pause();
      problem.textContent = 'This take has 512 inputs. Start a new recording.';
      return;
    }
    // Editing a paused or replayed take branches from the visible pose.
    if (mode!=='recording') {
      take.cues = take.cues.filter(cue=>cue.at<=at);
    }
    take.cues.push({ at,action,...targetPoint,speed:speed.valueAsNumber,
      facing:facing.value==='' ? null : facing.valueAsNumber });
    trace = compile(take);
    run('recording');
    refresh();
  }
  function drag(p: Point,commit: boolean) {
    setTarget({x:Number(p.x.toFixed(3)),z:Number(p.z.toFixed(3))});
    editingTarget = true;
    if (commit) act('walk');
    else draw();
  }
  const actions:Action[] = ['walk','guard','stop'];
  if (animations.some(a=>a.name===clips.land)) {
    const land = document.createElement('button');
    land.textContent = 'Land';
    panel.querySelector('.actions')!.append(land);
    actions.push('land');
  }
  for (const [i,button] of Array.from(panel.querySelectorAll<HTMLButtonElement>('.actions button')).entries()) {
    const action = actions[i]!;
    button.onclick = () => act(action);
  }
  for (const input of [x,z,speed,facing,fade]) {
    let saved = input.value;
    input.onfocus = () => {
      if (mode==='replaying' && input!==fade) pause();
      saved = input.value;
    };
    input.onkeydown = event => {
      if (event.key==='Escape') input.value = saved;
      if (event.key==='Enter'||event.key==='Escape') input.blur();
    };
    input.onchange = () => {
      if (!input.validity.valid) {
        input.value = saved;
        return;
      }
      saved = input.value;
      if (input===x || input===z) {
        setTarget({x:x.valueAsNumber,z:z.valueAsNumber});
      }
      if (input===fade) refresh();
      else if (activeRoute && input===speed) reset(entrance(activeRoute,speed.valueAsNumber));
      else if (mode==='recording') act(pose(trace,clock.at(performance.now())).cue.action);
      else {
        editingTarget = true;
        draw();
      }
    };
  }
  function empty() {
    reset({origin:{x:0,z:0},duration:frame,cues:[]});
  }
  record.onclick = () => {
    if (mode==='recording') pause();
    else {
      const target = targetPoint;
      empty();
      setTarget(target);
      run('recording');
      refresh();
    }
  };
  panel.querySelector<HTMLButtonElement>('.clear')!.onclick = empty;
  panel.querySelector<HTMLButtonElement>('.example')!.onclick = () => reset(example(speed.valueAsNumber),1.25+4*frame);
  panel.querySelector<HTMLButtonElement>('.inspect')!.onclick = close;
  deck.querySelector<HTMLButtonElement>('.replay')!.onclick = () => {
    seek(0);
    run('replaying');
  };
  hold.onclick = () => {
    if (mode!=='paused') pause();
    else {
      if (clock.at(0)>=take.duration) seek(0);
      run('replaying');
    }
  };
  timeline.oninput = () => seek(timeline.valueAsNumber);
  stamp.onfocus = pause;
  stamp.onchange = () => seek(stamp.validity.valid ? stamp.valueAsNumber : clock.at(0));
  stamp.onkeydown = event => {
    if (event.key==='Escape') stamp.value = String(clock.at(0));
    if (event.key==='Escape'||event.key==='Enter') stamp.blur();
  };
  stamp.onblur = draw;
  deck.querySelector<HTMLButtonElement>('.prev')!.onclick = () => seek(clock.at(performance.now())-frame);
  deck.querySelector<HTMLButtonElement>('.next')!.onclick = () => seek(clock.at(performance.now())+frame);
  for (const control of [baseline,split,probe,fitted,surface]) control.onchange = refresh;
  overlay.onchange = draw;
  panel.querySelector<HTMLButtonElement>('.save-take')!.onclick = () => {
    pause();
    const data = {
      actor:part.key,role,detail:document.querySelector<HTMLSelectElement>('#level')!.value,
      scene:activeRoute?.name ?? 'grid',take,probe:probe.value,fades,fitted:fitted.checked,surface:fitted.checked && !activeRoute ? surface.value : 'Level',seconds:clock.at(0),
      camera:{eye:stage.camera.position.toArray(),target:stage.controls.target.toArray()},
      measurements:recordings, sampleHz:60, units:'m', source:'Workshop preview'};
    options.save('motion-take.json',new Blob([JSON.stringify(data)],{type:'application/json'}));
  };
  const problem = document.getElementById('problem')!;
  const file = field('take-file');
  panel.querySelector<HTMLButtonElement>('.open-take')!.onclick = () => file.click();
  file.onchange = async () => {
    const input = file.files?.[0];
    if (!input) return;
    file.value = '';
    const version = ++revision;
    try {
      if (input.size > 2_000_000) throw new Error('Take exceeds 2 MB');
      const data = await input.text();
      if (version!==revision) return;
      const next = readTake(data,activeRoute?.name ?? 'grid');
      if (next.cues.some(c=>!actions.includes(c.action))) {
        throw new Error('Missing source action for this resident');
      }
      if (activeRoute) {
        const path = entrance(activeRoute,next.cues[0]?.speed ?? 1);
        if (next.duration!==path.duration || next.origin.x!==path.origin.x || next.origin.z!==path.origin.z ||
            next.cues.length!==path.cues.length || path.cues.some((step,i)=>{
              const cue = next.cues[i]!;
              return step.action!==cue.action || step.at!==cue.at || step.x!==cue.x || step.z!==cue.z ||
                step.speed!==cue.speed || step.facing!==cue.facing;
            })) {
          throw new Error('Take does not match the selected door path');
        }
      }
      problem.textContent = '';
      reset(next);
    } catch (error) {
      if (version===revision) problem.textContent = String(error);
    }
  };
  for (const [i,route] of routes.entries()) ground.add(new Option(route.name,String(i)));
  ground.onchange = async () => {
    const version = ++revision;
    const chosen = routes[ground.selectedIndex-1];
    pause();
    problem.textContent = '';
    try {
      const district = chosen && await options.load(chosen);
      if (version!==revision) {
        if (district) release(district);
        return;
      }
      activeRoute = chosen;
      for (const input of [record,x,z,facing,...panel.querySelectorAll<HTMLButtonElement>('.actions button,.clear,.example')]) {
        input.disabled = !!chosen;
      }
      panel.querySelector('.help')!.textContent = chosen
        ? 'Door approach · Preview follows the packaged ground-floor path.'
        : 'Drag the ring or enter a target. Walk steers toward it.';
      world.environment(district, chosen?.path.map(([x,y,z])=>new THREE.Vector3(x,y+.02,z)));
      if (chosen) {
        speed.min = '0.1';
        if (speed.valueAsNumber < .1) speed.value = '.1';
        reset(entrance(chosen,speed.valueAsNumber));
      }
      else { speed.min = '0.05'; empty(); }
    } catch (error) {
      if (version===revision) {
        ground.selectedIndex = activeRoute ? routes.indexOf(activeRoute)+1 : 0;
        problem.textContent = String(error);
      }
    }
  };
  function visibility() {
    if (document.hidden) pause();
  }
  document.addEventListener('visibilitychange',visibility);
  reset(take,1.25+4*frame);
  return {
    replace(source: THREE.Object3D, clips: THREE.AnimationClip[]) {
      world.replace(source,clips);
      refresh();
    },
    dispose() {
      revision++;
      if (request!==undefined) cancelAnimationFrame(request);
      document.removeEventListener('visibilitychange',visibility);
      panel.remove();
      deck.remove();
      fit.onclick = rawFit;
      world.dispose();
    },
  };
}
