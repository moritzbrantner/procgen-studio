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
const recipes = Bun.spawnSync(['python3', '-B', join(import.meta.dir, 'kit.py'), ...(family ? [family] : [])]);
if (recipes.exitCode) throw new Error(recipes.stderr.toString());
const linked = process.env.STOCK_LINKS ? await Bun.file(process.env.STOCK_LINKS).json() : linkFamilies(JSON.parse(recipes.stdout.toString()));
const parts = expandFamilies(linked);
const project = await openProject({ out: join(output, 'studio'), 'producer-cache': process.env.GAME_PARTS_CACHE }, root);
const report = await buildAssemblies({ parts, selected, project, output, assets, spec, finishStock });
await writeFile(join(output,'families.json'),JSON.stringify(linked,null,2));
for (const item of report) console.log(item.action, item.id, item.blenderRuns ?? 0, 'Blender runs');
