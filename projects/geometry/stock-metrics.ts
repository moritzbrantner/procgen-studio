type Vec3 = readonly [x: number, y: number, z: number];
type Uv = readonly [u: number, v: number];

// UV area is measured before wrapping. Repeated tiles still consume texels.
export function texelDensity(a:Vec3,b:Vec3,c:Vec3,uvA:Uv,uvB:Uv,uvC:Uv,width:number,height:number): number | null {
  const x = b[0]-a[0], y = b[1]-a[1], z = b[2]-a[2];
  const i = c[0]-a[0], j = c[1]-a[1], k = c[2]-a[2];
  const twiceArea = Math.hypot(y*k-z*j,z*i-x*k,x*j-y*i);
  const textureArea = Math.abs((uvB[0]-uvA[0])*(uvC[1]-uvA[1])-(uvB[1]-uvA[1])*(uvC[0]-uvA[0]));
  if (!Number.isFinite(twiceArea+textureArea+width+height) || width<=0 || height<=0) throw new Error('Invalid triangle or map');
  if (twiceArea < 1e-12) return null;
  return Math.sqrt(width*height*textureArea/twiceArea);
}

export function referenceLevel(levels: readonly { referenceMaxDistance?: number | null }[], distance: number): number {
  if (!Number.isFinite(distance) || distance<0) throw new Error('Invalid distance');
  const index = levels.findIndex(l => l.referenceMaxDistance == null || distance < l.referenceMaxDistance);
  if (index<0) throw new Error('No distant level');
  return index;
}

export function mipBytes(edge: number): number {
  if (!Number.isInteger(edge) || edge<=0) throw new Error('Invalid map size');
  let bytes = 0;
  for (;edge>=1;edge=Math.floor(edge/2)) bytes+=4*edge*edge;
  return bytes;
}
