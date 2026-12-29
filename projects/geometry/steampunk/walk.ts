import assert from 'node:assert/strict';

type Vec3 = [x: number, y: number, z: number];
type Box = { id?: string; min: Vec3; max: Vec3 };

// glTF Y is height and negative Z leads from the street into the house.
// Follow a swept 56 cm square footprint. Step up when its leading edge reaches a riser.
export function checkRoute(boxes: readonly Box[], door: number, floors: number) {
  let height = 0;
  let previous: [x: number, y: number] = [door, -2.35];
  const walk = (x: number, y: number, expected: number) => {
    const [a, b] = previous;
    const steps = Math.max(1, Math.ceil(Math.hypot(x - a, y - b) / .025));
    for (let i = 1; i <= steps; i++) {
      const px = a + (x-a)*i/steps, pz = -b - (y-b)*i/steps;
      const touched = boxes.filter(({ min, max }) => min[0] < px+.28 && max[0] > px-.28 && min[2] < pz+.28 && max[2] > pz-.28);
      const support = touched.map(box => box.max[1]).filter(top => top <= height+.201);
      if (pz >= 1.89) support.push(0);
      const top = Math.max(...support);
      assert(Math.abs(top-height) <= .201, 'Missing support or excessive step at ' + [px,pz,height]);
      for (const box of touched) assert(box.max[1] <= top+.001 || box.min[1] >= top+1.8,
        'Blocked by ' + box.id + ' at ' + [px,pz,top]);
      height = top;
    }
    previous = [x, y];
    assert(Math.abs(height-expected) < .001, 'Unexpected landing height at ' + [x,y,height]);
  };
  walk(door,-1,0);
  for (let level=0; level<floors-1; level++) {
    const z = level*3;
    walk(-1.44,-.36,z);
    walk(-1.44,1.32,z+.8);
    walk(1.38,1.32,z+3);
    walk(1.38,.36,z+3);
    walk(-.52,.36,z+3);
    walk(-.52,-.46,z+3);
  }
  for (let level=floors-1; level>0; level--) {
    const z = level*3;
    walk(-.52,.36,z);
    walk(1.38,.36,z);
    walk(1.38,1.32,z);
    walk(-1.44,1.32,z-2.2);
    walk(-1.44,-.36,z-3);
    walk(-.52,-.46,z-3);
  }
  walk(door,-1,0);
  walk(door,-2.35,0);
}

// Reject visual walls across the doorway even when a collider was left out.
// The doorway pieces are axis-aligned. Test the volume above the threshold.
export function checkEntrance(triangles: readonly (readonly Vec3[])[], door: number) {
  const limits = [[0,door-.5,door+.5], [1,.1,2.2], [2,1.73,2.21]] as const;
  for (const triangle of triangles) {
    const clear = limits.some(([axis,lo,hi]) =>
      triangle.every(point => point[axis] < lo) || triangle.every(point => point[axis] > hi));
    assert(clear, 'Display mesh blocks the doorway');
  }
}
