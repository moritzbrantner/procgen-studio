// Build in the real Studio adapter. Keep one cache for all the graphs that share components.
import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { expandFamilies, linkFamilies } from '../stock-families.mjs';
import { buildAssemblies } from '../stock-build.mjs';
import { openProject } from '../project.mjs';

const root = resolve(import.meta.dir, '../../..');
const output = resolve(process.argv[2] ?? 'artifacts/foundry');
const selected = new Set(process.argv.slice(3));
const assets = resolve(process.env.GEOMETRY_ASSET_TOOLING ?? '.producers/asset-tooling');
const { finishStock } = await import(join(assets, 'scripts/finish-stock.ts'));
const family = process.env.STOCK_FAMILY;
const spec = family ? await Bun.file(family).json() : {};
function recipe(script) {
  const result = Bun.spawnSync(['python3', '-B', join(import.meta.dir, script), ...(family ? [family] : [])]);
  if (result.exitCode) throw new Error(result.stderr.toString());
  return result.stdout.toString();
}
const linked = process.env.STOCK_LINKS
  ? await Bun.file(process.env.STOCK_LINKS).json()
  : linkFamilies(JSON.parse(recipe('kit.py')));
if (process.env.STOCK_LINKS && family) {
  recipe('family.py');
  const keys = new Set(linked.assemblies.map(item => item.id.replace(/-inside$/, '')));
  for (const key of Object.keys(spec.overrides ?? {})) {
    if (!keys.has(key)) throw new Error('Unknown linked assembly ' + key);
  }
}
const parts = expandFamilies(linked);
const project = await openProject({ out: join(output, 'studio'), 'producer-cache': process.env.GAME_PARTS_CACHE }, root);
const report = await buildAssemblies({ parts, selected, project, output, assets, spec, finishStock });
await writeFile(join(output,'families.json'),JSON.stringify(linked,null,2));
for (const item of report) console.log(item.action, item.id, item.blenderRuns ?? 0, 'Blender runs');
