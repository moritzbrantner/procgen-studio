export function incomingEdges(nodes, connections) {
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

export function expandFamilies(library) {
  if (library.version !== 1) throw new Error('Unsupported assembly library');
  const keys = new Set();
  for (const { id } of library.assemblies) {
    if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/.test(id) || keys.has(id))
      throw new Error('Invalid or duplicate assembly ' + id);
    keys.add(id);
  }
  if (!keys.size) throw new Error('Empty assembly library');
  return library.assemblies.map(({ instances, connections, ...header }) => {
    const incoming = incomingEdges(instances, connections);
    const complete = new Set(), active = new Set();
    function visit(id) {
      if (active.has(id)) throw new Error('Cyclic branch ' + id);
      if (complete.has(id)) return;
      active.add(id);
      for (const [source] of incoming.get(id)) visit(source.slice(0, source.lastIndexOf('.')));
      active.delete(id);
      complete.add(id);
    }
    for (const { id } of instances) visit(id);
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

// A branch is the transitive input graph of a selected node. Keep IDs so a
// component used by both the display and a collider remains a single object.
export function focusBranch(document, root) {
  if (!root) return document;
  const inputs = new Map(document.nodes.map(n => [n.id, []]));
  for (const edge of document.edges) inputs.get(edge.targetNodeId).push(edge.sourceNodeId);
  const scope = new Set([root]);
  for (const id of scope) {
    if (!inputs.has(id)) throw new Error('Missing branch ' + id);
    for (const input of inputs.get(id)) scope.add(input);
  }
  const nodes = document.nodes.filter(n => scope.has(n.id));
  const left = Math.min(...nodes.map(n => n.x ?? 0)) - 40;
  const top = Math.min(...nodes.map(n => n.y ?? 0)) - 40;
  return { ...document, nodes: nodes.map(n => ({...n, x: (n.x ?? 0) - left, y: (n.y ?? 0) - top})),
    edges: document.edges.filter(edge => scope.has(edge.targetNodeId)) };
}

export function mergeBranch(document, before, after) {
  if (before === document) return after;
  const inside = new Set(before.nodes.map(n => n.id));
  const origin = before.nodes[0];
  const anchor = document.nodes.find(n => n.id === origin.id);
  const x = (anchor.x ?? 0) - origin.x, y = (anchor.y ?? 0) - origin.y;
  const replacements = new Map(after.nodes.map(n => [n.id, {...n, x: n.x + x, y: n.y + y}]));
  const hidden = document.edges.filter(e => !inside.has(e.targetNodeId));
  for (const edge of hidden) {
    if (inside.has(edge.sourceNodeId) && !replacements.has(edge.sourceNodeId))
      throw new Error('This output is still connected outside the branch');
  }
  const ids = new Set(document.nodes.map(n => n.id));
  const extra = [...replacements.values()].filter(n => !inside.has(n.id));
  if (extra.some(n => ids.has(n.id))) throw new Error('Duplicate node outside branch');
  const nodes = document.nodes.flatMap(n => inside.has(n.id) ? replacements.get(n.id) ?? [] : n);
  const edges = new Map(after.edges.map(e => [e.id, e]));
  const merged = document.edges.flatMap(e => inside.has(e.targetNodeId) ? edges.get(e.id) ?? [] : e);
  const old = new Set(before.edges.map(e => e.id));
  return { ...document, nodes: [...nodes, ...extra], edges: [...merged, ...after.edges.filter(e => !old.has(e.id))] };
}

export function dependents(library, definition) {
  return library.assemblies.filter(a => a.instances.some(n => n.definition === definition)).map(a => a.id);
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const wires = document => document.edges.map(e => [e.sourceNodeId, e.sourcePortId, e.targetNodeId, e.targetPortId].join('/')).sort();

// Only inspector settings are inherited. Layout stays local. Never silently
// discard a rewire or allow two conflicting writes to the same shared input.
export function editFamily(source, id, before, after, scope) {
  if (!['local', 'shared'].includes(scope)) throw new Error('Expected local or shared edit');
  const library = structuredClone(source);
  const assembly = library.assemblies.find(a => a.id === id);
  const old = new Map(before.nodes.map(n => [n.id, n]));
  const current = new Map(after.nodes.map(n => [n.id, n]));
  if (!assembly || !same(wires(before), wires(after)) || old.size !== current.size || current.size !== after.nodes.length)
    throw new Error('Save topology changes as a standalone workflow first.');
  const patches = new Map();
  for (const instance of assembly.instances) {
    const node = current.get(instance.id), previous = old.get(instance.id);
    if (!node || !previous || node.kind !== previous.kind || node.label !== previous.label)
      throw new Error('Save renamed or replaced nodes as a standalone workflow first.');
    // A module lays its members out in local coordinates. Merely opening it
    // must not overwrite the original full-assembly layout.
    if (previous.x !== node.x) instance.x = node.x;
    if (previous.y !== node.y) instance.y = node.y;
    const shared = library.definitions[instance.definition];
    for (const key of Object.keys(node.data)) {
      if (key === '$library' || same(node.data[key], previous.data[key])) continue;
      if (!Object.hasOwn(previous.data, key)) throw new Error('Unknown setting ' + key);
      if (scope === 'local') {
        if (same(shared.settings[key], node.data[key])) delete instance.overrides?.[key];
        else (instance.overrides ??= {})[key] = structuredClone(node.data[key]);
        continue;
      }
      const patch = patches.get(shared) ?? new Map();
      if (patch.has(key) && !same(patch.get(key), node.data[key])) throw new Error('Conflicting shared changes to ' + node.label);
      patch.set(key, node.data[key]);
      patches.set(shared, patch);
      delete instance.overrides?.[key];
    }
  }
  for (const [definition, patch] of patches) {
    Object.assign(definition.settings, structuredClone(Object.fromEntries(patch)));
    definition.revision++;
  }
  return library;
}
