// Write a Geometry graph from a short list of nodes and connections, each node as the palette adds it today.
//   bun scripts/new-graph.mjs LIST.json GRAPH.workflow.json [--asset-tooling DIR] [--out DIR]
// The list names every node's group, its place and the settings that differ from the group's defaults, and every
// connection as "node.output" to "node.input". See projects/geometry/README.md, "Write a graph from a list".
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { graphFromList } from '../projects/geometry/catalog.mjs';
import { openProject, options } from '../projects/geometry/project.mjs';

const usage = 'Usage: bun scripts/new-graph.mjs LIST.json GRAPH.workflow.json [--asset-tooling DIR] [--out DIR]';
const { values, positionals } = parseArgs({ allowPositionals: true, options: { ...options, out: { type: 'string' } } });
const [listFile, graphFile] = positionals;
if (!listFile || !graphFile) {
  console.error(usage);
  process.exit(2);
}
try {
  // The project's own output directory, so the library is read from its cache and not listed by Blender again.
  const project = await openProject(values, resolve(import.meta.dir, '..'));
  const text = JSON.stringify(graphFromList(JSON.parse(await readFile(listFile, 'utf8')), project.catalog), null, 2) + '\n';
  // The graph must compile: every setting within its limits, every connection allowed.
  project.compile(text);
  await writeFile(graphFile, text);
  console.log(`${graphFile}: ${JSON.parse(text).document.nodes.length} nodes`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
