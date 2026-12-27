import {ranges} from './motion/resources.mjs';
import {contactSurface} from './motion/fixture.mjs';
// Bundle a portable inspector for a checked runtime kit. Keep each shared buffer
// and image once, even when different families and distance levels use it.
import { checkResident, residentRole } from './motion/catalog.mjs';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const [, , kit, profile, output, ...blocks] = process.argv;
if (!kit || !profile || !output) throw new Error('Expected stock kit, material profile and output HTML');
const assets = resolve(process.env.GEOMETRY_ASSET_TOOLING ?? '.producers/asset-tooling');
const { parts, version, units, up } = await Bun.file(join(kit,'parts.json')).json();
if (version !== 1 || units !== 'm' || up !== 'Y' || !parts.length) throw new Error('Expected a stock kit in metres, Y up');
const spec = await Bun.file(profile).json();
const validate = Bun.spawnSync(['python3', '-B', join(import.meta.dir, 'steampunk/family.py'), resolve(profile)]);
if (validate.exitCode) throw new Error(validate.stderr.toString());
const blobs = Object.create(null);
const models = Object.create(null);
async function checked({path, sha256, byteLength}, folder) {
  if (!/^[\w-]+(?:\.[\w-]+)+$/.test(path)) throw new Error('Invalid stock path');
  const bytes = await readFile(join(folder,path));
  if (bytes.length !== byteLength || createHash('sha256').update(bytes).digest('hex') !== sha256)
    throw new Error('Stale stock resource ' + path);
  return bytes;
}
const motion = [];
const runtime = process.env.STOCK_RUNTIME;
if (runtime) {
  const { validateBytes } = createRequire(join(assets,'package.json'))('gltf-validator');
  const index = await Bun.file(join(runtime,'index.json')).json();
  if (index.version!==1 || index.up!=='Y' || index.units!=='m') throw new Error('Expected Y-up runtime models');
  const library = process.env.STOCK_LIBRARY;
  const presets = library ? await Bun.file(process.env.STOCK_RESIDENTS ?? join(import.meta.dir,'steampunk/residents.json')).json() : [];
  for (const {name,kind,levels,role:exported} of index.models) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9 _-]*$/.test(name) || !['resident','habitat'].includes(kind))
      throw new Error('Invalid runtime model');
    const preset = presets.find(p=>p.name===name);
    const original = kind==='resident' && preset ? await residentRole(library,preset,levels,exported) : undefined;
    if (original && exported && (original.bundle!==exported.bundle || original.body!==exported.body ||
        original.height!==exported.height || original.attachment?.item!==exported.attachment?.item ||
        original.attachment?.socket!==exported.attachment?.socket || original.clips.some(clip=>
          !exported.clips.some(c=>c.name===clip.name && c.source.animationSha256===clip.source.animationSha256)))) {
      throw new Error('Resident source mismatch for '+name);
    }
    const role = exported ?? original;
    for (const {binding} of role?.clips ?? []) {
      if (binding) contactSurface(parts,binding.part,binding.surface);
    }
    for (const [i,level] of levels.entries()) {
      level.variant = 'lod'+i;
      const bytes = await checked({...level, byteLength:level.bytes},join(runtime,name));
      const report = await validateBytes(new Uint8Array(bytes));
      if (report.issues.numErrors || report.issues.numWarnings) {
        const issues = report.issues.messages.filter(item => item.severity<2).map(item => item.message);
        throw new Error(name+' '+level.variant+' failed validation. '+issues.join(', '));
      }
      if (role) checkResident(bytes,role);
      level.ranges = ranges(bytes).map(chunk=>{
        const id = createHash('sha256').update(chunk).digest('hex');
        blobs[id] ??= chunk.toString('base64');
        return id;
      });
    }
    motion.push({ key:name, kind, role, levels, contacts:[], options:{family:kind} });
  }
}
const districts = [];
for (const folder of blocks) {
  const { waterfront } = await import(join(assets,'scripts/stock-waterfront.ts'));
  const { crossing } = await import(join(assets,'scripts/stock-crossing.ts'));
  const layout = await Bun.file(join(folder,'layout.json')).json();
  const plan = waterfront(parts,layout.seed,layout.waterfront);
  if (JSON.stringify(plan) !== JSON.stringify(layout.plan)) throw new Error('Stale waterfront');
  const { boxes,path,stops } = crossing(parts,plan);
  const manifest = await Bun.file(join(folder,'manifest.json')).json();
  const level = manifest.assets.find(a => a.key === 'a-block' && a.variant === 'default');
  if (!level || districts.some(d => d.seed === layout.seed)) throw new Error('Missing block or duplicate seed');
  const buildings = plan.placements.filter(item => item.role === 'building');
  districts.push({
    key:'Canal · '+layout.seed, levels:[level], seed:layout.seed, stops, path,
    contacts:[{role:'collision', boxes}], buildings, length:plan.length,
    min:[-plan.length/2, -3.3, -plan.depth-plan.walk-plan.width/2],
    max:[plan.length/2, 0, plan.depth+plan.walk+plan.width/2],
  });
}
for (const part of [...parts,...districts]) {
  const folder = part.stops ? blocks[districts.indexOf(part)] : kit;
  for (const level of part.levels) {
    const model = JSON.parse((await checked(level,folder)).toString());
    const resources = new Map(level.resources.map(r => [r.uri, r]));
    for (const ref of [...model.buffers, ...model.images]) {
      const file = resources.get(ref.uri);
      if (!file || !/\.(bin|png)$/.test(file.path)) throw new Error('Unknown resource ' + ref.uri);
      blobs[file.sha256] ??= (await checked(file,folder)).toString('base64');
      ref.uri = file.sha256;
    }
    if (part.stops) level.path = part.seed+'-'+level.path;
    models[level.path] = model;
  }
}
const habitats = motion.some(item=>item.kind==='habitat');
const engine = resolve(process.env.GEOMETRY_RENDER_ENGINE ?? '.producers/render-engine');
async function bundle(entry) {
  const result = await Bun.build({
    entrypoints: [join(import.meta.dir,entry)], target:'browser', minify:true, format:'iife',
    define: {HAS_HABITAT:String(habitats)},
    plugins: [{ name: 'stock-surface', setup(build) {
      build.onResolve({ filter: /^engine-wind$/ }, () => ({ path: join(engine,'packages/three-lighting/src/wind.ts') }));
      build.onResolve({ filter: /^plant-bounds$/ }, () => ({ path: join(assets,'src/vegetation-motion.ts') }));
      build.onResolve({ filter: /^stock-surface$/ }, () => ({ path: join(assets,'src/stock-surface.ts') }));
    } }],
  });
  if (!result.success) throw new Error(result.logs.join('\n'));
  return result.outputs[0].text();
}
const worker = await bundle('stock-paint.mjs');
const client = await bundle('workshop-browser.mjs');
const data = JSON.stringify({ parts, districts, motion, models, blobs, spec, worker }).replaceAll('<','\\u003c');
const page = await Bun.file(join(import.meta.dir,'workshop.html')).text();
await writeFile(output,page.replace('<!-- workshop -->', () =>
  '<script id="library" type="application/json">'+data+'</script><script>'+client.replaceAll('</script','<\\/script')+'</script>'));
console.log('Packed',parts.length,'assemblies,',Object.keys(models).length-districts.length,'levels and',districts.length,'districts');
