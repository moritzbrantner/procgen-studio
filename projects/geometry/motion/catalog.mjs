import {join} from 'node:path';

// Keep only the real descriptors for the clips present in the portable file.
export async function residentRole(library, preset, levels) {
  const {bundles} = await Bun.file(join(library,'library.json')).json();
  const body = 'humanoid-body-'+preset.fit;
  const bundle = bundles.find(b=>b.release===body);
  if (!bundle || !/^[a-f0-9]{64}$/.test(bundle.sha256)) throw new Error('Missing body '+body);
  for (const path of Object.keys(bundle.hashes)) {
    if (!/^attachments\/[a-f0-9]{64}\.json$/.test(path)) continue;
    const data = await Bun.file(join(library,bundle.sha256,path)).json();
    if (data.schema!=='humanoid-clips-v1') continue;
    if (data.up!=='+Y' || data.facing!=='+Z' || data.units!=='m') throw new Error('Unexpected motion axes');
    const clips = levels[0].clips.map(name=>{
      const clip = data.clips.find(c=>c.name===name);
      if (!clip?.source || clip.rootMotion!=='in-place' || !(clip.durationSeconds>0)) {
        throw new Error('Missing in-place descriptor for '+name);
      }
      return clip;
    });
    return {body,fit:preset.fit,height:preset.height,attachment:preset.attachment,clips,
      units:data.units,up:data.up,facing:data.facing};
  }
  throw new Error('Missing clips for '+body);
}

export function checkResident(bytes,role) {
  const doc = JSON.parse(bytes.toString('utf8',20,20+bytes.readUInt32LE(12)));
  const controls = doc.nodes.find(n=>n.extras?.Height);
  const socket = doc.nodes.find(n=>n.name===role.attachment.socket);
  if (Math.abs((controls?.extras.Height ?? 0)-role.height)>1e-5 ||
      !doc.nodes.some(n=>n.name?.toLowerCase()==='superhero_'+role.fit) ||
      !socket?.children?.some(i=>doc.nodes[i].name===role.attachment.item.replace(/^equipment\./,''))) {
    throw new Error('Mismatched resident body, height or socket');
  }
  for (const clip of role.clips) {
    const animation = doc.animations.find(a=>a.name===clip.name);
    const duration = animation && Math.max(...animation.samplers.map(s=>doc.accessors[s.input].max[0]));
    if (!duration || Math.abs(duration-clip.durationSeconds)>.0001) throw new Error('Mismatched clip '+clip.name);
  }
}
