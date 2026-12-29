import type {Assembly,Box} from '../workshop.ts';

// Look up the same authored solid when packing and when loading the preview.
export function contactSurface(parts:readonly Pick<Assembly,'key'|'contacts'|'levels'>[],key:string,surface?:string) {
  const part = parts.find(p=>p.key===key);
  const contact = part?.contacts.find(c=>c.role==='collision');
  const box = surface ? contact?.boxes?.find(b=>b.id===surface) : contact;
  const {min,max} = box ?? {};
  if (!part || !min || !max || ![min,max].every(v=>Array.isArray(v) && v.length===3 && v.every(Number.isFinite)) ||
      max[1]<=0 || ([0,1,2] as const).some(i=>min[i]>=max[i])) throw new Error('Missing contact surface on '+key);
  const solid:Box = {...box,min,max};
  return {part,box:solid};
}
