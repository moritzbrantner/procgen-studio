import {expect,test} from 'bun:test';
import {drive,hinge,tooth,type Drive,type Hinge} from '../projects/geometry/motion/mechanism.ts';
import catalog from '../projects/geometry/steampunk/mechanisms.json';

const rig = catalog[0] as Drive;
const door = catalog[1] as Hinge;
test('an external pair and the slider derive from the same reversible crank',()=>{
  for (const [a,b] of catalog[0]!.pairs!) {
    const start = drive(rig,a!,b!,0);
    for(const t of [-2,-.25,.25,1,1.3,2]){
      const state = drive(rig,a!,b!,t);
      expect((state.follower-start.follower)*b!).toBeCloseTo(-(state.driver-start.driver)*a!,10);
      expect(state.head.distanceTo(state.pin)).toBeCloseTo(rig.rod,10);
      expect(Math.abs(state.extension-rig.rod)).toBeLessThanOrEqual(rig.crank+1e-8);
      expect(Math.abs(state.valve)).toBeLessThanOrEqual(rig.valveLimit);
      expect(drive(rig,a!,b!,-t).extension).toBeCloseTo(state.extension,10);
    }
  }
  expect(()=>drive(rig,0,24,1)).toThrow('geometry');
  expect(()=>drive({...rig,rod:.01},16,24,1)).toThrow('geometry');
  expect(()=>drive({...rig,slide:rig.axis},16,24,1)).toThrow('axis');
  expect(tooth(0,-.24,{teeth:16,diameter:.48},.062)).toBeUndefined();
});

test('mirroring preserves swing and height and the handle follows the leaf back to rest',()=>{
  const start = hinge(door,0,false);
  const end = hinge(door,door.period,false);
  expect(start.handle.distanceTo(end.handle)).toBeCloseTo(0,10);
  expect(hinge(door,door.period/2,false).turn).toBe(door.limit);
  for (const t of [0,.5,1,2,3.8]){
    const {handle,turn} = hinge(door,t,false);
    const mirror = hinge(door,t,true);
    expect(mirror.handle.x).toBeCloseTo(-handle.x);
    expect(mirror.handle.y).toBeCloseTo(handle.y);
    expect(mirror.handle.z).toBeCloseTo(handle.z);
    expect(turn).toBeGreaterThanOrEqual(door.limit);
    expect(turn).toBeLessThanOrEqual(0);
  }
});
