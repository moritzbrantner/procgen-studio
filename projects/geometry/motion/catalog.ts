import {isDeepStrictEqual} from 'node:util';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import type {Resident,ResidentClip,ResidentRole} from '../workshop.ts';

type Bundle = {release:string; sha256:string; hashes:Record<string,string>};
/** The parts of a resident's GLB that the checks read. */
type ResidentGltf = {
  nodes:{name?:string;children?:number[];extras?:{Height?:number}}[]; skins:{joints:number[]}[];
  animations:{name:string;samplers:{input:number}[]}[]; accessors:{max:number[]}[];
};
type ExportedRole = Pick<ResidentRole,'clips'>;

// Keep only the real descriptors for the clips present in the portable file.
export async function residentRole(library:string, preset:Resident, levels:readonly {clips?:string[]}[], exported?:ExportedRole):Promise<ResidentRole> {
  const names = levels[0]?.clips ?? [];
  const {bundles}:{bundles:Bundle[]} = await Bun.file(join(library,'library.json')).json();
  const body = 'humanoid-body-'+preset.fit;
  const bundle = bundles.find(b=>b.release===body);
  if (!bundle || !/^[a-f0-9]{64}$/.test(bundle.sha256)) throw new Error('Missing body '+body);
  for (const path of Object.keys(bundle.hashes)) {
    if (!/^attachments\/[a-f0-9]{64}\.json$/.test(path)) continue;
    const bytes = await Bun.file(join(library,bundle.sha256,path)).bytes();
    if (createHash('sha256').update(bytes).digest('hex')!==bundle.hashes[path]) {
      throw new Error('Stale motion attachment for '+body);
    }
    const data:{schema:string;up:string;facing:string;units:string;clips:ResidentClip[]} = JSON.parse(new TextDecoder().decode(bytes));
    if (data.schema!=='humanoid-clips-v1') continue;
    if (data.up!=='+Y' || data.facing!=='+Z' || data.units!=='m') throw new Error('Unexpected motion axes');
    const clips = names.map((name):ResidentClip=>{
      const clip = data.clips.find(c=>c.name===name);
      const transition = preset.transitions?.find(t=>t.name===name);
      if (transition && !clip) {
        const derived = exported?.clips.find(c=>c.name===name);
        if (!derived || !isDeepStrictEqual(derived.source.recipe,transition) ||
            ![transition.from,transition.to].every(key=>names.includes(key))) {
          throw new Error('Mismatched transition '+name);
        }
        return derived;
      }
      if (!clip?.source || clip.rootMotion!=='in-place' || !(clip.durationSeconds>0)) {
        throw new Error('Missing in-place descriptor for '+name);
      }
      return clip;
    });
    return {body,bundle:bundle.sha256,fit:preset.fit,height:preset.height,...(preset.attachment ? {attachment:preset.attachment} : {}),clips,
      units:data.units,up:data.up,facing:data.facing};
  }
  throw new Error('Missing clips for '+body);
}

export function checkResident(bytes:Buffer,role:ResidentRole) {
  const {attachment} = role;
  const doc:ResidentGltf = JSON.parse(bytes.toString('utf8',20,20+bytes.readUInt32LE(12)));
  if (role.units!=='m' || role.up!=='+Y' || role.facing!=='+Z' ||
      role.body!=='humanoid-body-'+role.fit || doc.animations.length!==role.clips.length ||
      new Set(role.clips.map(c=>c.name)).size!==role.clips.length) {
    throw new Error('Invalid resident clip selection or space');
  }
  const controls = doc.nodes.find(n=>n.extras?.Height);
  const socket = doc.nodes.find(n=>n.name===attachment?.socket);
  if (Math.abs((controls?.extras?.Height ?? 0)-role.height)>1e-5 ||
      !doc.nodes.some(n=>n.name?.toLowerCase()==='superhero_'+role.fit) ||
      (attachment && !socket?.children?.some(i=>doc.nodes[i]?.name===attachment.item.replace(/^equipment\./,'')))) {
    throw new Error('Mismatched resident body, height or socket');
  }
  const rest = attachment?.rest;
  if (rest && !(['pelvisOffset','secondGrip'] as const).every(key=>{
    const point = rest[key];
    return Array.isArray(point) && point.length===3 && point.every(Number.isFinite) && Math.hypot(...point)<1;
  })) throw new Error('Invalid supporting grip');
  for (const clip of role.clips) {
    if (clip.overlay) {
      const allowed = new Set<string | undefined>();
      function descend(i:number) {
        const node = doc.nodes[i];
        if (!node || allowed.has(node.name)) return;
        allowed.add(node.name);
        for (const child of node.children ?? []) descend(child);
      }
      for (const child of doc.nodes.find(n=>n.name==='spine_01')?.children ?? []) descend(child);
      const bones = new Set(doc.skins[0]?.joints.map(i=>doc.nodes[i]?.name));
      if (!['sword.ready','carry.hang.walk'].includes(clip.role ?? '') || clip.strike || clip.defend ||
          !Array.isArray(clip.overlay) || !clip.overlay.length || new Set(clip.overlay).size!==clip.overlay.length ||
          clip.overlay.some(n=>!bones.has(n) || !allowed.has(n))) {
        throw new Error('Unsafe overlay on '+clip.name);
      }
    }
    const target = clip.binding;
    if (target) {
      const approved:Record<string,string> = {sit:'sit.chair.enter',seated:'sit.chair.loop',stand:'sit.chair.exit'};
      const {social} = clip, push = social?.doorPushSeconds, marker = target.marker===undefined ? undefined : clip.markers?.[target.marker];
      const timed = (seconds:number | undefined) => seconds!==undefined && Number.isFinite(seconds) && seconds>0 && seconds<clip.durationSeconds;
      const valid = target.operation==='place'
        ? attachment && marker!==undefined && Number.isFinite(marker) && marker>0 && marker<=clip.durationSeconds+.0001
        : target.operation==='push'
        ? clip.role==='interact.door.push' && (social?.doorDistanceMeters ?? 0)>0 &&
          Array.isArray(push) && push.length===2 && push.every(timed) && push[0]<push[1]
        : Object.hasOwn(approved,target.operation) && approved[target.operation]===clip.role &&
          social && Number.isFinite(social.seatHeightMeters) && social.seatHeightMeters>0 &&
          Array.isArray(social.seatPelvis) && social.seatPelvis.length===3 &&
          social.seatPelvis.every(Number.isFinite) &&
          (target.operation!=='sit' || timed(social.seatedSeconds)) &&
          (target.operation!=='stand' || timed(social.standSeconds));
      if (!valid || !role.clips.some(c=>c.name==='Idle_Loop') || !Number.isFinite(target.reach) || target.reach<=0 || target.reach>.3 ||
          !target.part || clip.strike || clip.overlay) throw new Error('Invalid contact binding on '+clip.name);
    }
    if (clip.travelAxis!==undefined && (!Array.isArray(clip.travelAxis) || clip.travelAxis.length!==2 ||
        !clip.travelAxis.every(Number.isFinite) || Math.abs(Math.hypot(...clip.travelAxis)-1)>.0001)) {
      throw new Error('Invalid travel axis for '+clip.name);
    }
    if (clip.support && (!(Number(clip.strideMeters)>0) || clip.strideMeters===Infinity ||
        clip.support.some(s=>!/^[lr]\.(heel|ball|toe)$/.test(s.point) || s.start===s.end ||
          ![s.start,s.end].every(v=>Number.isFinite(v) && v>=0 && v<=clip.durationSeconds+.0001)))) {
      throw new Error('Invalid fitted support for '+clip.name);
    }
    const animation = doc.animations.find(a=>a.name===clip.name);
    const duration = animation && Math.max(...animation.samplers.map(s=>doc.accessors[s.input]?.max[0] ?? NaN));
    if (!duration || Math.abs(duration-clip.durationSeconds)>.0001) throw new Error('Mismatched clip '+clip.name);
  }
}
