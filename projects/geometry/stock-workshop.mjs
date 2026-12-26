// Bundle a portable inspector for a checked runtime kit. Keep each shared buffer
// and image once, even when different families and distance levels use it.
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const [, , kit, profile, output] = process.argv;
if (!kit || !profile || !output) throw new Error('Expected stock kit, material profile and output HTML');
const assets = resolve(process.env.GEOMETRY_ASSET_TOOLING ?? '.producers/asset-tooling');
const { parts, version, units, up } = await Bun.file(join(kit,'parts.json')).json();
if (version !== 1 || units !== 'm' || up !== 'Y' || !parts.length) throw new Error('Expected a stock kit in metres, Y up');
const spec = await Bun.file(profile).json();
const validate = Bun.spawnSync(['python3', '-B', join(import.meta.dir, 'steampunk/family.py'), resolve(profile)]);
if (validate.exitCode) throw new Error(validate.stderr.toString());
const blobs = Object.create(null);
const models = Object.create(null);
async function checked({path, sha256, byteLength}) {
  if (!/^[\w-]+(?:\.[\w-]+)+$/.test(path)) throw new Error('Invalid stock path');
  const bytes = await readFile(join(kit,path));
  if (bytes.length !== byteLength || createHash('sha256').update(bytes).digest('hex') !== sha256)
    throw new Error('Stale stock resource ' + path);
  return bytes;
}
for (const part of parts) {
  for (const level of part.levels) {
    const model = JSON.parse((await checked(level)).toString());
    const resources = new Map(level.resources.map(r => [r.uri, r]));
    for (const ref of [...model.buffers, ...model.images]) {
      const file = resources.get(ref.uri);
      if (!file || !/\.(bin|png)$/.test(file.path)) throw new Error('Unknown resource ' + ref.uri);
      blobs[file.sha256] ??= (await checked(file)).toString('base64');
      ref.uri = file.sha256;
    }
    models[level.path] = model;
  }
}
async function bundle(entry) {
  const result = await Bun.build({
    entrypoints: [join(import.meta.dir,entry)], target:'browser', minify:true, format:'iife',
    plugins: [{ name: 'stock-surface', setup(build) {
      build.onResolve({ filter: /^stock-surface$/ }, () => ({ path: join(assets,'src/stock-surface.ts') }));
    } }],
  });
  if (!result.success) throw new Error(result.logs.join('\n'));
  return result.outputs[0].text();
}
const worker = await bundle('stock-paint.mjs');
const client = await bundle('workshop-browser.mjs');
const data = JSON.stringify({ parts, models, blobs, spec, worker }).replaceAll('<','\\u003c');
const page = await Bun.file(join(import.meta.dir,'workshop.html')).text();
await writeFile(output,page.replace('<!-- workshop -->', () =>
  '<script id="library" type="application/json">'+data+'</script><script>'+client.replaceAll('</script','<\\/script')+'</script>'));
console.log('Packed',parts.length,'assemblies and',Object.keys(models).length,'levels');
