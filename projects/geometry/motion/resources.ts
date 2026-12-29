type View = {byteOffset?:number; byteLength:number};
type Document = {bufferViews:View[]; accessors:{bufferView:number}[]; animations?:{samplers:{input:number;output:number}[]}[]};

// Preserve every byte of the portable GLB. Keep large views (including
// images) individually and join neighbouring short tracks into one range.
export function ranges(bytes:Buffer):Buffer[] {
  const size = bytes.readUInt32LE(12);
  const doc:Document = JSON.parse(bytes.toString('utf8',20,20+size));
  const binary = 28+size;
  const clips = new Set((doc.animations??[]).flatMap(a=>a.samplers.flatMap(s=>
    [s.input,s.output].map(i=>doc.accessors[i]?.bufferView))));
  const edges = new Set([0,binary,bytes.length]);
  const views = doc.bufferViews.map((view,i)=>({...view,clip:clips.has(i),at:binary+(view.byteOffset??0)}))
    .sort((a,b)=>a.at-b.at);
  let inClip = false;
  for (const {at,byteLength,clip} of views) {
    if (at<binary || at+byteLength>bytes.length) throw new Error('View outside GLB');
    if (inClip!==clip || (!clip && byteLength>=4096)) edges.add(at);
    if (!clip && byteLength>=4096) edges.add(at+byteLength);
    inClip = clip;
  }
  const offsets = [...edges].sort((a,b)=>a-b);
  return offsets.slice(1).map((end,i)=>bytes.subarray(offsets[i],end));
}

export function assemble(level:{bytes?:number;ranges?:string[]},blobs:Record<string,string>):ArrayBuffer {
  const bytes = new Uint8Array(level.bytes ?? 0);
  let at = 0;
  for (const id of level.ranges ?? []) {
    const data = blobs[id];
    if (!data) throw new Error('Missing GLB range');
    const part = Uint8Array.fromBase64(data);
    bytes.set(part,at);
    at += part.byteLength;
  }
  if (at!==bytes.length) throw new Error('Incomplete GLB');
  return bytes.buffer;
}
