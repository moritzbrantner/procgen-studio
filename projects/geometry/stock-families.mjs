// Each original node keeps its ID, position and ports. A definition describes one
// reusable branch. Instance settings override the published definition locally.
import { createHash } from 'node:crypto';
import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

function incomingEdges(nodes, connections) {
  const edges = new Map(nodes.map(({ id }) => [id, []]));
  if (edges.size !== nodes.length) throw new Error('Duplicate instance');
  const occupied = new Set();
  for (const [from, to] of connections) {
    const source = from.slice(0, from.lastIndexOf('.'));
    const target = to.slice(0, to.lastIndexOf('.'));
    if (!edges.has(source) || !edges.has(target)) throw new Error('Unknown wire endpoint ' + from + ' → ' + to);
    if (occupied.has(to)) throw new Error('Duplicate wire ' + to);
    occupied.add(to);
    edges.get(target).push([from, to]);
  }
  return edges;
}

export function linkFamilies(lists) {
  const definitions = Object.create(null);
  const assemblies = lists.map(({ nodes, connections, ...header }) => {
    const incoming = incomingEdges(nodes, connections);
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const linked = new Map(),
      pending = new Set();
    function visit(id) {
      if (linked.has(id)) return linked.get(id);
      if (pending.has(id) || !byId.has(id)) throw new Error('Unresolved or cyclic branch ' + id);
      pending.add(id);
      const { group, label, settings = {} } = byId.get(id);
      const inputs = Object.create(null);
      for (const [from, to] of incoming.get(id)) {
        const port = to.slice(id.length + 1);
        const dot = from.lastIndexOf('.');
        inputs[port] = { definition: visit(from.slice(0, dot)), output: from.slice(dot + 1) };
      }
      const branch = { group, label, settings, inputs };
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

export function expandFamilies(library) {
  if (library.version !== 1) throw new Error('Unsupported assembly library');
  return library.assemblies.map(({ instances, connections, ...header }) => {
    const incoming = incomingEdges(instances, connections);
    const links = new Map(instances.map((n) => [n.id, n.definition]));
    const nodes = instances.map(({ id, x, y, definition, overrides }) => {
      const branch = library.definitions[definition];
      if (!branch || !Number.isSafeInteger(branch.revision) || branch.revision < 1)
        throw new Error('Missing definition for ' + id);
      const wired = incoming.get(id);
      if (
        wired.length !== Object.keys(branch.inputs).length ||
        wired.some(([from, to]) => {
          const input = branch.inputs[to.slice(id.length + 1)];
          const dot = from.lastIndexOf('.');
          return !input || input.definition !== links.get(from.slice(0, dot)) || input.output !== from.slice(dot + 1);
        })
      )
        throw new Error('Branch wiring changed for ' + id);
      return { id, x, y, group: branch.group, label: branch.label, settings: { ...branch.settings, ...overrides } };
    });
    return { ...header, nodes, connections };
  });
}

if (import.meta.main) {
  const [, , output, ...directories] = process.argv;
  if (!output || !directories.length) throw new Error('Expected library.json and list directories');
  const parts = [];
  for (const dir of directories) {
    for (const name of (await readdir(dir)).sort()) {
      if (name.endsWith('.list.json')) parts.push(await Bun.file(join(dir, name)).json());
    }
  }
  if (!parts.length) throw new Error('No stock lists');
  await writeFile(output, JSON.stringify(linkFamilies(parts), null, 2));
}
