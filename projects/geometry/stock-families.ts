// Each original node keeps its ID, position and ports. A definition describes one
// reusable branch. Instance settings override the published definition locally.
import { createHash } from 'node:crypto';
import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { incomingEdges, type Assembly, type Definition, type FamilyLibrary, type PartList } from './family-document.ts';
export { expandFamilies } from './family-document.ts';

export function linkFamilies(lists: readonly PartList[]): FamilyLibrary {
  const definitions: FamilyLibrary['definitions'] = Object.create(null);
  const assemblies = lists.map(({ nodes, connections, ...header }): Assembly => {
    const incoming = incomingEdges(nodes, connections);
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const linked = new Map<string, string>(),
      pending = new Set<string>();
    function visit(id: string): string {
      const known = linked.get(id), node = byId.get(id);
      if (known !== undefined) return known;
      if (pending.has(id) || !node) throw new Error('Unresolved or cyclic branch ' + id);
      pending.add(id);
      const { group, label, settings = {} } = node;
      const inputs: Definition['inputs'] = Object.create(null);
      for (const [from, to] of incoming.get(id) ?? []) {
        const port = to.slice(id.length + 1);
        const dot = from.lastIndexOf('.');
        inputs[port] = { definition: visit(from.slice(0, dot)), output: from.slice(dot + 1) };
      }
      const branch = { group, ...(label === undefined ? {} : { label }), settings, inputs };
      const key = createHash('sha256').update(JSON.stringify(branch)).digest('hex');
      definitions[key] ??= { revision: 1, ...branch };
      linked.set(id, key);
      pending.delete(id);
      return key;
    }
    const instances = nodes.map(({ id, x, y }) => ({ id, x, y, definition: visit(id) }));
    return { ...header, instances, connections };
  });
  return { version: 1, definitions, assemblies };
}

if (import.meta.main) {
  const [, , output, ...directories] = process.argv;
  if (!output || !directories.length) throw new Error('Expected library.json and list directories');
  const parts: PartList[] = [];
  for (const dir of directories) {
    for (const name of (await readdir(dir)).sort()) {
      if (name.endsWith('.list.json')) parts.push(await Bun.file(join(dir, name)).json());
    }
  }
  if (!parts.length) throw new Error('No stock lists');
  await writeFile(output, JSON.stringify(linkFamilies(parts), null, 2));
}
