// A repeatable source catalog for the two local stock families. Write generated data outside the checkout.
import { techniqueExamples } from './techniques.ts';
import { isDeepStrictEqual } from 'node:util';
import { join, resolve } from 'node:path';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { linkFamilies, expandFamilies } from '../stock-families.ts';
import house from '../house.list.json' with { type: 'json' };
import { townHouse } from '../modules.ts';
import { graphFromList } from '../catalog.ts';
import { openProject } from '../project.ts';
import type { PartList } from '../family-document.ts';
import type { WorkflowDocument } from '../../../src/project.ts';

const root = resolve(import.meta.dir, '../../..');
const output = resolve(process.argv[2] ?? 'artifacts/stock');
const family = process.env.STOCK_FAMILY;
const generated = Bun.spawnSync(['python3', '-B', join(import.meta.dir, 'kit.py'), ...(family ? [family] : [])]);
if (generated.exitCode) throw new Error(generated.stderr.toString());
const parts: PartList[] = JSON.parse(generated.stdout.toString());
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
const modules = join(output, 'modules');
await mkdir(modules, { recursive: true });
const semantics = (doc: WorkflowDocument) => [
  new Map(doc.nodes.map(n => [n.id, [n.kind, n.data]])),
  new Set(doc.edges.map(e => JSON.stringify([e.sourceNodeId, e.sourcePortId, e.targetNodeId, e.targetPortId]))),
];
let migrated = 0;
for (const part of expandFamilies(library)) {
  const file = graphFromList(part, project.catalog);
  const document = project.organize(file.document);
  if (document !== file.document) {
    const nested = JSON.stringify({ ...file, document });
    const check = project.compile(nested);
    if (!isDeepStrictEqual(semantics(file.document), semantics(check.expanded))) {
      throw new Error('Grouping changed the executable workflow for ' + part.id);
    }
    await writeFile(join(modules, part.id + '.workflow.json'), nested + '\n');
    migrated++;
  }
  const text = JSON.stringify(file);
  project.compile(text);
  await writeFile(join(graphs, part.id + '.workflow.json'), text + '\n');
}
// A JSON import types its connections as string lists, not pairs.
const houseList = house as unknown as PartList;
const example = graphFromList({ ...houseList, nodes: [{ id:'house', group:'Town House', x:80, y:40 }], connections:[] }, project.catalog);
const houseParts = graphFromList(houseList, project.catalog).document;
example.document.nodes = example.document.nodes.map(node => townHouse(node, houseParts, { compact: true }));
project.compile(JSON.stringify(example));
await writeFile(join(output, 'House.workflow.json'), JSON.stringify(example) + '\n');
await writeFile(join(output, 'House.html'), project.author(example));
console.log(migrated, 'assemblies grouped and checked against the flat graphs');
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
