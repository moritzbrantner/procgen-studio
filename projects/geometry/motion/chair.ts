import {AnimationAction,AnimationClip,AnimationMixer,Object3D,Vector3} from 'three';
import {fitting,seatWeight,type Rest,type Binding,type BoundAction,type Fixture,type Settings} from './contact.ts';

export type Clip = {name:string;durationSeconds:number;strideMeters?:number;binding?:Binding;
  social?:NonNullable<BoundAction['social']> & {next?:string;startsFrom?:string}};
type SeatClip = Clip & BoundAction;
type Options = Settings & {interrupt:boolean; blockedExit:boolean};
const smooth = (fraction:number)=>{
  const t = Math.max(0,Math.min(1,fraction));
  return t*t*(3-2*t);
};

// Use the authored links. Unrelated seats can have different entry and exit timings.
export function route(clips:Clip[],entry:Clip) {
  const part = entry.binding?.part;
  const bound = (c:Clip):c is SeatClip=>!!c.binding && c.binding.part===part && !!c.social;
  const seat = clips.find(c=>c.name===entry.social?.next);
  const exit = clips.find(c=>c.binding?.operation==='stand' && c.binding.part===part && c.social?.startsFrom===seat?.name);
  const walk = clips.find(c=>c.name==='Walk_Loop');
  const turn = clips.find(c=>c.name==='Turn_Right');
  if (entry.binding?.operation!=='sit' || !bound(entry) || !seat || !bound(seat) ||
      seat.binding.operation!=='seated' || !exit || !bound(exit) || !walk?.strideMeters || !turn) return;
  const pivot = walk.durationSeconds*.5;
  const sit = pivot+turn.durationSeconds;
  const rest = sit+entry.durationSeconds;
  const stand = rest+seat.durationSeconds;
  const leave = stand+exit.durationSeconds;
  return {walk,turn,entry,seat,exit,pivot,sit,rest,stand,leave,duration:leave+pivot,distance:walk.strideMeters*.5};
}

export function chairTrip(root:Object3D, clips:Map<string,AnimationClip>, scale:number,
  plan:NonNullable<ReturnType<typeof route>>, prop?:{item:string;rest?:Rest}) {
  const mixer = new AnimationMixer(root);
  const origin = root.position.clone(), rotation = root.quaternion.clone();
  const {walk,turn,entry,seat,exit,pivot,sit,rest,stand,leave,distance} = plan;
  const active = new Map<string,AnimationAction>();
  for (const clip of [walk,turn,entry,seat,exit]) {
    const action = mixer.clipAction(clips.get(clip.name)!).play();
    action.enabled=false;
    active.set(clip.name,action);
  }
  function layer(clip:Clip,t:number,weight=1) {
    const action=active.get(clip.name)!;
    action.enabled=true;
    action.time=Math.min(t,action.getClip().duration);
    action.setEffectiveWeight(weight);
  }
  let source:SeatClip = entry;
  const at=(name:string)=>root.getObjectByName(name)!.getWorldPosition(new Vector3());
  const solver = fitting(root,prop?.item ?? '',scale,t=>{layer(source,t); mixer.update(0);},()=>{});
  function reset() {
    solver.restore();
    for (const action of active.values()) action.enabled=false;
    root.position.copy(origin);
    root.quaternion.copy(rotation);
  }
  function draw(fixture:Fixture,t:number,options:Options) {
    reset();
    const {surface,root:chair} = fixture;
    const center = surface.getCenter(chair.position.clone());
    const shift = options.shift+(options.moving ? Math.sin(t*3)*.035 : 0);
    chair.scale.y=options.height/surface.max.y;
    chair.position.set(shift-center.x,0,entry.social!.seatPelvis[2]*scale-center.z);
    const out = Math.hypot(shift,options.height-entry.social!.seatHeightMeters*scale)>entry.binding.reach;
    const refused = options.blocked || out;
    // Reverse the approach before contact. Replaying a seek must never
    // manufacture a seated frame after the target became unavailable.
    const cutoff = sit+entry.social!.seatedSeconds!*.48;
    const back = options.interrupt && t>=cutoff;
    const time = refused ? 0 : back ? Math.max(0,2*cutoff-t) : t;
    if (time<sit) {
      const elapsed=Math.max(0,time-pivot);
      const walking=1-smooth(elapsed/.16);
      const entering=smooth((time-sit+.16)/.16);
      layer(walk,Math.min(pivot,time),walking);
      layer(turn,elapsed,1-walking-entering);
      layer(entry,0,entering);
      mixer.update(0);
      root.position.z+=distance*Math.max(0,1-time/pivot);
      // The turning source already rotates its hips. Compensate that
      // heading, including the blend back into the seated entry.
      const hips=at('thigh_l').sub(at('thigh_r'));
      const yaw=Math.atan2(-hips.z,hips.x);
      const target=Math.PI*(1-smooth(elapsed/turn.durationSeconds));
      root.rotateY(target-yaw*Math.min(1,elapsed/.15)*Math.min(1,(sit-time)/.16));
      if (refused) return options.blocked?'Unavailable · blocked approach':'Unavailable · out of reach';
      if (back) return 'Interrupted · leaving chair';
      return time<pivot?'Approaching chair':'Turning to sit';
    }
    if (time>=leave && !options.blockedExit) {
      const age = time-leave;
      const weight = smooth(age/.16);
      layer(exit,exit.durationSeconds,1-weight);
      layer(walk,age,weight);
      mixer.update(0);
      root.position.z+=distance*Math.min(1,age/pivot);
      return 'Walking away';
    }
    source = time<rest ? entry : time<stand || options.blockedExit ? seat : exit;
    const local = source===entry ? time-sit : source===exit ? time-stand : (time-rest)%seat.durationSeconds;
    const status = solver.sampleAt(source,fixture,local,{...options,shift,moving:false});
    if (status.startsWith('Unavailable')) return status;
    const grasp=seatWeight(source,local);
    if (grasp>0 && prop?.rest && !solver.cradle(grasp,prop.rest)) return 'Unavailable · supporting hand';
    if (options.blockedExit && time>=stand) return 'Exit blocked · '+status;
    return (back?'Interrupted · ':source===exit?'Standing · ':'')+status;
  }
  function dispose() {
    reset();
    mixer.stopAllAction();
    mixer.uncacheRoot(root);
  }
  return {draw,dispose};
}
