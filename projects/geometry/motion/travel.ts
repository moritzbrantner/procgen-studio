import {pose, type Point, type Trace} from './trace.ts';

const stopped = {x:0,z:0};

export function groundDistance(from:Point, to:Point, support:Point=stopped) {
  return Math.hypot(to.x-from.x-support.x,to.z-from.z-support.z);
}

export function wrapped(yaw:number) {
  return Math.atan2(Math.sin(yaw),Math.cos(yaw));
}

function turn(from:number,to:number,seconds:number) {
  const cap = 7*Math.max(0,seconds);
  return from+Math.max(-cap,Math.min(cap,wrapped(to-from)));
}

// Derive phase from accepted support-relative travel. Queries never advance the clock.
export function travel(trace:Trace,time:number) {
  const state = pose(trace,time);
  let metres = 0, heading = 0, walking = false, started = 0;
  let previous = trace.segments[0]!;
  for (let i=1;i<=state.index;i++) {
    const current = trace.segments[i]!;
    if (i===1 && current.at===0) {
      heading = current.yaw;
    } else {
      heading = turn(heading,previous.yaw,current.at-previous.at);
    }
    const distance = groundDistance(previous.from,current.from);
    metres += distance;
    const remaining = groundDistance(current.from,current);
    const moving: boolean = current.action==='walk' && remaining>(walking ? .002 : .008);
    if (moving && (!walking || previous.arrival<current.at)) {
      started = current.at;
    }
    walking = moving;
    previous = current;
  }
  const cue = state.cue;
  metres += groundDistance(cue.from,state);
  const yaw = turn(heading,cue.yaw,time-cue.at);
  const error = wrapped(cue.yaw-yaw);
  const remaining = groundDistance(state,cue);
  walking = walking && time<cue.arrival;
  const direction = Math.atan2(cue.x-cue.from.x,cue.z-cue.from.z);
  const lateral = wrapped(direction-cue.yaw);
  return {...state,yaw,error,metres,remaining,walking,lateral,started};
}

export type Gait = {name:string; duration:number; stride:number};

export function chooseGait(state:Pick<ReturnType<typeof travel>,'lateral'|'cue'>, available:Map<string,Gait>) {
  const forward = available.get('Walk_Loop')!;
  const angle = Math.abs(state.lateral);
  const side = state.lateral>0 ? 'Left' : 'Right';
  const suffix = angle>Math.PI*.75 ? 'Bwd_Loop' : angle>Math.PI*.25 ? 'Strafe_'+side+'_Loop' : 'Fwd_Loop';
  const walk = suffix==='Fwd_Loop' ? forward : available.get('Walk_'+suffix);
  const jog = available.get('Jog_'+suffix);
  const run = available.get('Run_'+suffix);
  const pace = (g:Gait)=>g.stride/g.duration;
  // Compare relative playback rates. On some fits jog covers slightly more
  // ground per second than sprint. Still reserve the fastest requests for run.
  if (run && state.cue.speed>Math.sqrt(pace(run)*pace(jog ?? walk ?? forward))) return run;
  if (jog && (!walk || state.cue.speed>Math.sqrt(pace(walk)*pace(jog)))) return jog;
  return walk ?? run ?? forward;
}

// Preserve cycle phase, including when a speed change selects a different gait.
export function cycles(trace:Trace,t:number,gaits:Map<string,Gait>) {
  let phase = 0;
  for (const [i,cue] of trace.segments.entries()) {
    if (cue.at>=t) { break; }
    if (cue.action!=='walk') { continue; }
    const until = Math.min(t,cue.arrival,trace.segments[i+1]?.at ?? Infinity);
    if (until<=cue.at) { continue; }
    const lateral = wrapped(Math.atan2(cue.x-cue.from.x,cue.z-cue.from.z)-cue.yaw);
    const gait = chooseGait({cue,lateral},gaits);
    phase += (until-cue.at)*cue.speed/gait.stride;
  }
  return phase;
}
