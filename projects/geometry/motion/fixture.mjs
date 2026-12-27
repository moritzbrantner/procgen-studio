// Look up the same authored solid when packing and when loading the preview.
export function contactSurface(parts,key,surface) {
  const part = parts.find(p=>p.key===key);
  const contact = part?.contacts.find(c=>c.role==='collision');
  const box = surface ? contact?.boxes?.find(b=>b.id===surface) : contact;
  if (![box?.min,box?.max].every(v=>Array.isArray(v) && v.length===3 && v.every(Number.isFinite)) ||
      box.max[1]<=0 || box.min.some((v,i)=>v>=box.max[i])) throw new Error('Missing contact surface on '+key);
  return {part,box};
}
