// A repeatable source catalog for the two local stock families. Write generated data outside the checkout.
import { techniqueExamples } from './techniques.mjs';
import { join, resolve } from 'node:path';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { linkFamilies, expandFamilies } from '../stock-families.mjs';
import { graphFromList } from '../catalog.mjs';
import { openProject } from '../project.mjs';

const root = resolve(import.meta.dir, '../../..');
const output = resolve(process.argv[2] ?? 'artifacts/stock');
const family = process.env.STOCK_FAMILY;
const generated = Bun.spawnSync(['python3', '-B', join(import.meta.dir, 'kit.py'), ...(family ? [family] : [])]);
if (generated.exitCode) throw new Error(generated.stderr.toString());
const parts = JSON.parse(generated.stdout.toString());
const games = join(import.meta.dir, '../game-parts');
for (const name of (await readdir(games)).sort()) {
  if (name.endsWith('.list.json')) parts.push(await Bun.file(join(games, name)).json());
}
if (process.argv.includes('--techniques')) parts.unshift(...techniqueExamples());
const library = linkFamilies(parts);
if (family) library.recipe = await Bun.file(family).json();
const project = await openProject({ out: join(output, 'project'), 'producer-cache': process.env.GAME_PARTS_CACHE }, root);
const graphs = join(output, 'graphs');
await mkdir(graphs, { recursive: true });
for (const part of expandFamilies(library)) {
  const text = JSON.stringify(graphFromList(part, project.catalog));
  project.compile(text);
  await writeFile(join(graphs, part.id + '.workflow.json'), text + '\n');
}
await writeFile(join(output, 'Assemblies.html'), project.author(library));
await writeFile(join(output, 'families.json'), JSON.stringify(library, null, 2));
console.log(
  parts.length,
  'assemblies',
  parts.reduce((n, p) => n + p.nodes.length, 0),
  'nodes',
  Object.keys(library.definitions).length,
  'definitions',
);
