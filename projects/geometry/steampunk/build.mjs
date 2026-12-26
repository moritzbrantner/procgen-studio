// Build in the real Studio adapter. Keep one cache for all the graphs that share components.
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { graphFromList } from '../catalog.mjs';
import { openProject } from '../project.mjs';

const root = resolve(import.meta.dir, '../../..');
const output = resolve(process.argv[2] ?? 'artifacts/foundry');
const selected = new Set(process.argv.slice(3));
const assets = resolve(process.env.GEOMETRY_ASSET_TOOLING ?? '.producers/asset-tooling');
const { finishStock } = await import(join(assets, 'scripts/finish-stock.ts'));
const recipes = Bun.spawnSync(['python3', join(import.meta.dir, 'kit.py')]);
if (recipes.exitCode) throw new Error(recipes.stderr.toString());
const parts = JSON.parse(recipes.stdout.toString());
const project = await openProject({ out: join(output, 'studio'), 'producer-cache': process.env.GAME_PARTS_CACHE }, root);
await mkdir(join(output, 'graphs'), { recursive: true });
for (const part of parts) {
  if (selected.size && !selected.has(part.id)) continue;
  const text = JSON.stringify(graphFromList(part, project.catalog));
  const compiled = project.compile(text);
  await writeFile(join(output, 'graphs', part.id + '.workflow.json'), text + '\n');
  console.log('Building', part.id, part.nodes.length);
  const run = await project.bake(compiled, crypto.randomUUID());
  const files = await finishStock(run, join(output, 'models', part.id));
  console.log('Finished', part.id, files[0].triangles, run);
}
for (const id of selected) if (!parts.some(p => p.id === id)) throw new Error('Unknown part ' + id);
