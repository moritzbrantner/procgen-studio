// Build in the real Studio adapter. Keep one cache for all the graphs that share components.
import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { FamilyLibrary } from '../family-document.ts';
import type { Profile } from '../workshop.ts';
import { expandFamilies, linkFamilies } from '../stock-families.ts';
import { buildAssemblies, type FinishStock } from '../stock-build.ts';
import { openProject } from '../project.ts';

const root = resolve(import.meta.dir, '../../..');
const output = resolve(process.argv[2] ?? 'artifacts/foundry');
const selected = new Set(process.argv.slice(3));
const assets = resolve(process.env.GEOMETRY_ASSET_TOOLING ?? '.producers/asset-tooling');
const { finishStock }: { finishStock: FinishStock } = await import(join(assets, 'scripts/finish-stock.ts'));
const family = process.env.STOCK_FAMILY;
const supplied: Profile = family ? await Bun.file(family).json() : {};
function recipe(script: string) {
  const result = Bun.spawnSync(['python3', '-B', join(import.meta.dir, script), ...(family ? [family] : [])]);
  if (result.exitCode) throw new Error(result.stderr.toString());
  return result.stdout.toString();
}
const linked: FamilyLibrary & { recipe?: Profile } = process.env.STOCK_LINKS
  ? await Bun.file(process.env.STOCK_LINKS).json()
  : linkFamilies(JSON.parse(recipe('kit.py')));
if (linked.recipe) {
  const validated = Bun.spawnSync(['python3', '-B', join(import.meta.dir, 'family.py'), '--linked'],
    { stdin: Buffer.from(JSON.stringify(linked.recipe)) });
  if (validated.exitCode) throw new Error(validated.stderr.toString());
}
if (process.env.STOCK_LINKS && family) {
  recipe('family.py');
  const keys = new Set(linked.assemblies.map(item => item.id.replace(/-inside$/, '')));
  for (const key of Object.keys(supplied.overrides ?? {})) {
    if (!keys.has(key)) throw new Error('Unknown linked assembly ' + key);
  }
}
// A saved wing must keep its size and route on the next linked rebuild.
// A new paint profile can replace surface settings without changing the layout.
const previous: Profile = linked.recipe ?? {};
const spec: Profile = !family ? previous : !process.env.STOCK_LINKS ? supplied : {
  version: 1, defaults: supplied.defaults ?? {}, overrides: Object.fromEntries(
    [...new Set(linked.assemblies.map(item => item.id.replace(/-inside$/, '')))].map(key => {
      const { layers: _layers, weather: _weather, ...layout } = { ...previous.defaults, ...previous.overrides?.[key] };
      return [key, { ...layout, ...supplied.overrides?.[key] }];
    })),
};
if (spec.version) linked.recipe = spec;
const parts = expandFamilies(linked);
const project = await openProject({ out: join(output, 'studio'), 'producer-cache': process.env.GAME_PARTS_CACHE }, root);
const report = await buildAssemblies({ parts, selected, project, output, assets, spec, finishStock });
await writeFile(join(output,'families.json'),JSON.stringify(linked,null,2));
for (const item of report) console.log(item.action, item.id, item.blenderRuns ?? 0, 'Blender runs');
