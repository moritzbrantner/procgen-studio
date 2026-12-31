// Change a node of a saved Geometry graph over to another group of the producer's library, as the palette adds it today.
//   bun scripts/replace-node.ts GRAPH.workflow.json NODE "Group Name" [setting=value ...] [--keep] [--id NEW]
//     [--label TEXT] [--port old=new ...] [--asset-tooling DIR]
// Settings not named take the group's defaults, or with --keep the node's own values: use --keep with the node's own
// group to follow a library change. A group with more settings makes a taller node: the nodes it would cover move down
// by the height it gained, and the command names each. See projects/geometry/README.md, "Change a node over to another
// group".
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { groupKind, replaceGeometryNode } from '../projects/geometry/catalog.ts';
import { makeRoom } from '../projects/geometry/place.ts';
import { openProject } from '../projects/geometry/project.ts';
import type { WorkflowFile } from '../src/project.ts';

const usage = 'Usage: bun scripts/replace-node.ts GRAPH.workflow.json NODE "Group Name" [setting=value ...] [--keep] [--id NEW] [--label TEXT] [--port old=new ...] [--asset-tooling DIR]';
const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  keep: { type: 'boolean' }, id: { type: 'string' }, label: { type: 'string' }, port: { type: 'string', multiple: true },
  'asset-tooling': { type: 'string' },
} });
const [file, node, group, ...pairs] = positionals;
if (!file || !node || !group) {
  console.error(usage);
  process.exit(2);
}
const pair = (text: string): [string, string] => {
  const at = text.indexOf('=');
  if (at < 1) throw new Error(`Expected name=value, got ${text}`);
  return [text.slice(0, at), text.slice(at + 1)];
};
try {
  // The project's own output directory, so the library is read from its cache and not listed by Blender again.
  const project = await openProject({ 'asset-tooling': values['asset-tooling'] }, resolve(import.meta.dir, '..'));
  const saved: WorkflowFile = JSON.parse(await readFile(file, 'utf8'));
  const settings = Object.fromEntries(pairs.map(pair).map(([key, value]) => [key, JSON.parse(value)]));
  const replaced = replaceGeometryNode(saved.document, project.catalog, node, groupKind(group),
    { settings, keep: values.keep, id: values.id, label: values.label, ports: Object.fromEntries((values.port ?? []).map(pair)) });
  // The changeover found the node, so the saved graph has it.
  const { document, notices } = makeRoom(replaced, values.id ?? node, saved.document.nodes.find(item => item.id === node)!);
  const text = JSON.stringify({ ...saved, document }, null, 2) + '\n';
  // The graph must still compile: every setting within its limits, every connection allowed.
  project.compile(text);
  await writeFile(file, text);
  console.log([`${file}: ${node} is now ${group}`, ...notices].join('\n'));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
