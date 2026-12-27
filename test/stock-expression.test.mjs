import {expect,test} from 'bun:test';
import {glance} from '../projects/geometry/motion/expression.ts';

test('a rear target releases the gaze and the two sides have symmetric limits',()=>{
  for(const sign of [-1,1]) {
    expect(Math.abs(glance(.5,180*sign,false).yaw)).toBe(0);
    expect(glance(.5,80*sign,false).yaw*sign).toBeLessThan(48*Math.PI/180);
    expect(glance(.5,48*sign,false).yaw*sign).toBeCloseTo(48*Math.PI/180);
    expect(glance(.5,35*sign,true).yaw).toBeCloseTo(-glance(1.75,35*sign,true).yaw);
  }
  expect(glance(.81,0,false).blink).toBeCloseTo(1);
  expect(glance(.43,0,false).blink).toBe(0);
});
