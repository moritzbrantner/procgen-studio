import {type AnimationClip} from 'three';
import {type Role} from './rig.ts';
import {clips,type Trace,type Action} from './trace.ts';
import {chooseGait,cycles,travel,type Gait} from './travel.ts';

export function gaitLibrary(animations:AnimationClip[],role?:Role) {
  const available = new Map<string,Gait>();
  for (const clip of animations) {
    const source = role?.clips.find(c=>c.name===clip.name);
    const speed = source?.groundSpeedMetersPerSecond ?? source?.sourceRootSpeedMetersPerSecond;
    const stride = source?.strideMeters ?? (speed && speed*clip.duration*role!.height);
    if (stride && stride>0) {
      available.set(clip.name,{name:clip.name,duration:clip.duration,stride});
    }
  }
  return available;
}

type Contribution = {name:string;seconds:number;weight:number};
export function fittedLayers(trace:Trace, time:number, part:{action:Action;age:number;weight:number},
  available:Map<string,Gait>, durations:Map<string,number>):Contribution[] {
  // An outgoing walk keeps its own direction and last phase across an interruption.
  const interrupted = trace.changes.find(c=>c.at>time-part.age+1e-7 && c.at<=time);
  const at = interrupted ? Math.max(0,interrupted.at-1e-8) : time;
  const state = travel(trace,at);
  const primary = {name:clips[part.action],seconds:part.age,weight:part.weight};
  function pair(name:string,seconds:number,fraction:number) {
    if (!durations.has(name)) { return [primary]; }
    return [{...primary,weight:part.weight*(1-fraction)},
      {name,seconds,weight:part.weight*fraction}].filter(layer=>layer.weight>0);
  }
  if (part.action==='land') { return [primary]; }
  if (part.action==='guard') {
    const duration = durations.get('Guard_Enter');
    if (duration) {
      primary.seconds = Math.max(0,part.age-duration);
      if (part.age<duration) { return pair('Guard_Enter',part.age,1); }
    }
    return [primary];
  }
  if (part.action==='stop') {
    const previous = trace.changes[trace.changes.findIndex(c=>Math.abs(c.at-(time-part.age))<1e-7 && c.action===part.action)-1];
    const entered = previous?.action==='guard' && time-part.age-previous.at+1e-7>=(durations.get('Guard_Enter') ?? 0);
    if (entered && durations.has('Guard_Exit')) {
      const duration = durations.get('Guard_Exit')!;
      primary.seconds = Math.max(0,part.age-duration);
      if (part.age<duration) { return pair('Guard_Exit',part.age,1); }
    }
    return [primary];
  }
  const gait = chooseGait(state,available);
  const phase = cycles(trace,at,available)%1;
  primary.name = gait.name;
  primary.seconds = phase*gait.duration;
  // A change of pace or sideways direction is still a walk command.
  // Fade at the same cyclic phase even when the action has not changed.
  const age = at-state.cue.at;
  if (state.walking && age<.14 && state.cue.at>0) {
    const before = travel(trace,state.cue.at-1e-8);
    const previous = chooseGait(before,available);
    if (before.walking && previous.name!==gait.name) {
      return pair(previous.name,phase*previous.duration,1-age/.14);
    }
  }
  if (!state.walking || gait.name!=='Walk_Loop') { return [primary]; }
  const support = phase<.5 ? 'l' : 'r';
  const pivot = Math.abs(state.error);
  if (pivot>.2) {
    const name = state.error>0 ? 'Turn_Left' : 'Turn_Right';
    const elapsed = at-state.cue.at;
    const fraction = Math.min(1,elapsed*12,(pivot-.2)*2);
    return pair(name,Math.min(elapsed,durations.get(name) ?? 0),fraction);
  }
  const stopping = state.remaining<gait.stride*.4;
  const name = stopping ? 'Walk_Stop' : 'Walk_Start';
  const progress = stopping ? 1-state.remaining/(gait.stride*.4) : (at-state.started)/.35;
  if (progress>=0 && progress<1) {
    const weight = Math.sin(progress*Math.PI)*(support==='l' ? .7 : .45);
    return pair(name,progress*(durations.get(name) ?? 0),weight);
  }
  return [primary];
}
