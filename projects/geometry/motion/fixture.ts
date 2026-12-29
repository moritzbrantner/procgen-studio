import type {Assembly,Box,Contact,Vec3} from '../workshop.ts';

const isPoint = (value:unknown):value is Vec3 => Array.isArray(value) && value.length===3 && value.every(Number.isFinite);
const isBox = (solid:Box | Contact | undefined):solid is Box => isPoint(solid?.min) && isPoint(solid.max);

// Look up the same authored solid when packing and when loading the preview.
export function contactSurface(parts:readonly Pick<Assembly,'key'|'contacts'|'levels'>[],key:string,surface?:string) {
  const part = parts.find(p=>p.key===key);
  const contact = part?.contacts.find(c=>c.role==='collision');
  const box = surface ? contact?.boxes?.find(b=>b.id===surface) : contact;
  if (!part || !isBox(box) || box.max[1]<=0 || ([0,1,2] as const).some(i=>box.min[i]>=box.max[i])) {
    throw new Error('Missing contact surface on '+key);
  }
  return {part,box};
}
