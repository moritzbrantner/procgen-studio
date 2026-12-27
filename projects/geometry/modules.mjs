// A geometry workflow has one result node, with all of its output ports. Only
// explicitly exposed inputs cross the boundary. The embedded definition travels
// with each instance, so a saved graph never needs the author's browser storage.
const prefix = 'geometry.workflow.';
export const isModule = node => node?.kind?.startsWith(prefix);
export const moduleOf = node => isModule(node) ? node.data.$module : undefined;
const byId = (document, id) => {
  const node = document.nodes.find(item => item.id === id);
  if (!node) throw new Error('Missing workflow part ' + id);
  return node;
};
const getPort = (node, id) => {
  const port = node.inputs?.find(input => input.id === id);
  if (!port) throw new Error(node.label + ' has no input ' + id);
  return port;
};
const validKey = key => /^[a-z][a-z0-9_]*$/i.test(key) && !Object.hasOwn(Object.prototype, key);
const connected = (doc, id, key) => doc.edges.some(e => e.targetNodeId === id && e.targetPortId === key);

export function makeModule(node, definition, kind = prefix + crypto.randomUUID(), overrides = {}) {
  const { graph, root, bindings } = definition;
  const output = byId(graph, root);
  const outputs = definition.outlets?.map(({ nodeId, portId, wrapperPortId }) => {
    const child = byId(graph, nodeId);
    const port = child.outputs?.find(p => p.id === portId);
    if (!port) throw new Error('Missing workflow output ' + portId);
    return { ...port, id: wrapperPortId, label: child.label + ' · ' + port.label };
  }) ?? output.outputs;
  const inputs = new Map(), data = { $module: definition };
  for (const { key, nodeId, portId, label, factor } of bindings) {
    if (!validKey(key)) throw new Error('Invalid parameter name ' + key);
    const child = byId(graph, nodeId);
    const port = getPort(child, portId);
    if (connected(graph, nodeId, portId)) throw new Error('Hide ' + child.label + ' · ' + port.label + ' before wiring it internally.');
    if (inputs.has(key)) continue;
    if (factor !== undefined) throw new Error('A scaled binding needs a direct input first');
    inputs.set(key, { ...port, id: key, label: label ?? port.label });
    if (Object.hasOwn(child.data ?? {}, portId)) data[key] = Object.hasOwn(overrides, key) ? overrides[key] : child.data[portId];
  }
  return { id: node.id, label: node.label, kind, x: node.x, y: node.y, ...(node.minimized ? { minimized: true } : {}), inputs: [...inputs.values()], outputs, data };
}

export function asTemplate(node, templates, seen = new Map()) {
  if (seen.has(node)) return seen.get(node);
  const { graph, bindings } = moduleOf(node);
  const inspectorFields = [];
  for (const port of node.inputs) {
    const { nodeId, portId } = bindings.find(b => b.key === port.id);
    const child = byId(graph, nodeId);
    const template = isModule(child) ? asTemplate(child, templates, seen) : templates.find(t => t.kind === child.kind);
    const source = template?.inspectorFields?.find(field => field.path === portId);
    if (source) inspectorFields.push({ ...source, path: port.id, label: port.label, defaultValue: node.data[port.id],
      ...(source.inlinePort ? { inlinePort: { direction: 'input', id: port.id } } : {}) });
  }
  const { kind, inputs, outputs, data, label } = node;
  const template = { id: kind, kind, label, inputs, outputs, data, inspectorFields, category: 'My workflows',
    description: graph.nodes.length + ' parts · Double-click to open' };
  seen.set(node, template);
  return template;
}

// The producer wires same-name inputs and sizes the three window types from
// storey height. Door dimensions are independent of the building footprint.
export function townHouse(node, graph, { compact = false } = {}) {
  const bindings = [];
  for (const { id: key, label } of node.inputs) {
    for (const part of graph.nodes) {
      if (part.id === 'door' && key === 'width') continue;
      if (part.kind.endsWith('.window') && key === 'width') continue;
      if (Object.hasOwn(part.data, key)) bindings.push({ key, label, nodeId: part.id, portId: key });
    }
  }
  for (const id of ['window', 'wide-window', 'gable-window']) {
    for (const [portId, factor] of Object.entries({ width: id === 'wide-window' ? .67 : .3, height: .455, frame: .094, bar: .034 })) {
      bindings.push({ key: 'floor_height', nodeId: id, portId, factor });
    }
  }
  const definition = { graph, root: 'house', bindings };
  const full = makeModule(node, definition, prefix + 'town-house', node.data);
  if (!compact) return full;
  // Hide secondary settings only for new instances. Their values remain on
  // the respective parts. Keep the driver for the scaled window dimensions.
  const primary = new Set(['seed','width','depth','floors','floor_height','windows','roof_height']);
  return makeModule(node, { ...definition, graph: applied(full, definition),
    bindings: bindings.filter(binding => primary.has(binding.key)) }, prefix + 'compact-house');

}

export function expose(module, nodeId, portId, visible) {
  const { graph, bindings } = module;
  const child = byId(graph, nodeId);
  const port = getPort(child, portId);
  const match = b => b.nodeId === nodeId && b.portId === portId;
  const previous = bindings.find(match);
  if (visible === Boolean(previous)) return module;
  if (!visible) {
    // Removing a driver's main port also disconnects its derived values.
    const driver = bindings.find(b => b.key === previous.key);
    return { ...module, bindings: bindings.filter(b => !match(b) && (driver !== previous || b.key !== previous.key)) };
  }
  let key = portId;
  for (let i = 2; bindings.some(b => b.key === key); i++) key = portId + '_' + i;
  return { ...module, bindings: [...bindings, { key, nodeId, portId, label: child.label + ' · ' + port.label }] };
}

// Match the float32 products used by Blender's Math nodes.
const scaled = (value, factor) => Math.fround(Math.fround(value) * Math.fround(factor));
function applied(instance, definition, execute = false) {
  const { graph, bindings } = definition;
  const changes = new Map();
  for (const { key, nodeId, portId, factor } of bindings) {
    if (!Object.hasOwn(instance.data, key)) continue;
    const value = instance.data[key];
    const data = changes.get(nodeId) ?? { ...byId(graph, nodeId).data };
    data[portId] = factor === undefined ? value : execute ? scaled(value, factor) : Number((value * factor).toPrecision(12));
    changes.set(nodeId, data);
  }
  return { ...graph, nodes: graph.nodes.map(n => changes.has(n.id) ? { ...n, data: changes.get(n.id) } : n) };
}

export function localCopy(node) {
  const definition = moduleOf(node);
  return makeModule(node, { ...definition, graph: applied(node, definition) });
}

// Update the definition without erasing instance overrides. A changed public
// value on the edited instance also updates other instances still at default.
export function revise(node, next) {
  const old = moduleOf(node);
  const defaults = makeModule(node, old, node.kind).data;
  const overrides = Object.fromEntries(Object.entries(node.data).filter(([key, value]) =>
    key !== '$module' && JSON.stringify(value) !== JSON.stringify(defaults[key])));
  return makeModule(node, next, node.kind, overrides);
}

export function replaceShared(doc, kind, definition) {
  return { ...doc, nodes: doc.nodes.map(node => {
    if (node.kind === kind) return revise(node, definition);
    const child = moduleOf(node);
    if (!child) return node;
    return revise(node, { ...child, graph: replaceShared(child.graph, kind, definition) });
  }) };
}

// Gather only exclusively owned upstream nodes. Keep cross-branch inputs wired
// to their original source, including branches shared by collision and display.
export function wrapBranch(doc, root, label, kind) {
  const output = byId(doc, root);
  const included = new Set([root]);
  const incoming = new Map(), consumers = new Map();
  for (const edge of doc.edges) {
    if (!incoming.has(edge.targetNodeId)) incoming.set(edge.targetNodeId, []);
    if (!consumers.has(edge.sourceNodeId)) consumers.set(edge.sourceNodeId, []);
    incoming.get(edge.targetNodeId).push(edge.sourceNodeId);
    consumers.get(edge.sourceNodeId).push(edge.targetNodeId);
  }
  for (const id of included) for (const source of incoming.get(id) ?? []) {
    if (consumers.get(source).every(target => included.has(target))) included.add(source);
  }
  const members = doc.nodes.filter(n => included.has(n.id));
  const left = Math.min(...members.map(n => n.x ?? 0)), top = Math.min(...members.map(n => n.y ?? 0));
  const graph = { nodes: members.map(n => ({ ...n, x: (n.x ?? 0) - left + 40, y: (n.y ?? 0) - top + 40 })), edges: [] };
  const bindings = [], edges = [];
  for (const edge of doc.edges) {
    if (!included.has(edge.targetNodeId)) edges.push(edge);
    else if (included.has(edge.sourceNodeId)) graph.edges.push(edge);
    else {
      const node = byId(doc, edge.targetNodeId), port = getPort(node, edge.targetPortId);
      const key = 'input_' + (bindings.length + 1);
      bindings.push({ key, nodeId: node.id, portId: port.id, label: node.label + ' · ' + port.label });
      edges.push({ ...edge, targetNodeId: root, targetPortId: key });
    }
  }
  const wrapper = makeModule({ ...output, label }, { graph, root, bindings }, kind);
  return { ...doc, edges, nodes: doc.nodes.filter(n => !included.has(n.id) || n.id === root).map(n => n.id === root ? wrapper : n) };
}

export function modularStock(document, layout) {
  if (document.nodes.length < 14 || document.nodes.some(isModule)) return document;
  let result = document;
  for (const node of document.nodes) {
    if (node.kind !== 'geometry-nodes.group.fit-parts') continue;
    if (!result.nodes.some(n => n.id === node.id)) continue;
    const next = wrapBranch(result, node.id, node.label, prefix + 'parts-' + node.id);
    if (next.nodes.length + 1 < result.nodes.length) result = next;
  }
  if (!layout || result === document) return result;
  function arrange(graph) {
    const visible = graph.nodes.map(node => node.inputs.length > 16 || graph.nodes.length > 32 ? { ...node, minimized: true } : node);
    const placed = layout({ ...graph, nodes: visible }, { marginX: 36, marginY: 40 }).document;
    return { ...placed, nodes: placed.nodes.map(node => {
      const def = moduleOf(node);
      if (!def) return node;
      return makeModule(node, { ...def, graph: arrange(def.graph) }, node.kind, node.data);
    }) };
  }
  return arrange(result);
}

// The shared editor owns selection, composition and boundary discovery. Keep its
// exported sockets, including independent outputs from different child nodes.
export function adoptCompositions(document) {
  if (!document.nodes.some(n => n.kind === 'composed' && n.composition)) return document;
  const edges = document.edges.map(e => ({ ...e }));
  const nodes = document.nodes.map(node => {
    if (node.kind !== 'composed' || !node.composition) return node;
    const { nodes, edges: internal, inputBoundaries, outputBoundaries } = node.composition;
    const graph = adoptCompositions({ nodes, edges: internal });
    const root = outputBoundaries[0]?.nodeId ?? nodes.at(-1).id;
    const bindings = [];
    for (const { wrapperPortId, nodeId, portId } of inputBoundaries) {
      const connected = edges.filter(e => e.targetNodeId === node.id && e.targetPortId === wrapperPortId);
      if (!connected.length) continue;
      const key = 'input_' + (bindings.length + 1);
      bindings.push({ nodeId, portId, key, label: getPort(node, wrapperPortId).label });
      for (const edge of connected) edge.targetPortId = key;
    }
    return makeModule(node, { graph, root, bindings, outlets: outputBoundaries });
  });
  return { ...document, nodes, edges };
}

// Preserve the result ID for consumers, previews and saved links.
export function expandModules(document, path = [], unpack) {
  if (!document.nodes.some(isModule)) return { document, ids: new Map() };
  const names = new Set(document.nodes.map(n => n.id)), ids = new Map();
  let total = 0, serial = 0;
  function expand(graph, ancestry, scope, result) {
    if (ancestry.length > 24 || (total += graph.nodes.length) > 8192) throw new Error('Workflow nesting or node limit exceeded');
    const mapped = new Map();
    for (const node of graph.nodes) {
      if (!node.id || mapped.has(node.id)) throw new Error('Duplicate or missing workflow part ID');
      let id = node.id;
      if (result && id === result.root) id = result.id;
      else if (result && names.has(id)) {
        do { id = 'part-' + (++serial) + '-' + node.id.slice(-48); } while (names.has(id));
      }
      names.add(id);
      mapped.set(node.id, id);
      if (scope.length === path.length && scope.every((item,i) => item === path[i])) ids.set(node.id, id);
    }
    const nodes = [], edges = [], targets = new Map(), sources = new Map();
    for (const item of graph.nodes) {
      const node = { ...item, id: mapped.get(item.id) };
      if (!isModule(node) || (unpack && (ancestry.length || node.id !== unpack))) {
        if (unpack && result) {
          node.x = (node.x ?? 0) + result.x;
          node.y = (node.y ?? 0) + result.y;
        }
        nodes.push(node);
        continue;
      }
      const def = moduleOf(node);
      if (!def?.graph || !Array.isArray(def.bindings) || ancestry.includes(node.kind)) throw new Error('Invalid or recursive workflow ' + node.label);
      const expected = makeModule(node, def, node.kind);
      for (const side of ['inputs','outputs']) {
        const ports = list => JSON.stringify((list ?? []).map(p => [p.id, p.type, p.badge]));
        if (ports(expected[side]) !== ports(node[side])) throw new Error('Invalid workflow ports on ' + node.label);
      }
      if (Object.keys(node.data).some(key => !Object.hasOwn(expected.data, key))) throw new Error('Unknown workflow parameter on ' + node.label);
      const inner = expand(applied(node, def, true), [...ancestry, node.kind], [...scope, item.id], { root: def.root, id: node.id, x: node.x ?? 0, y: node.y ?? 0 });
      const outputs = new Map();
      for (const port of node.outputs) {
        const boundary = def.outlets?.find(b => b.wrapperPortId === port.id);
        const child = boundary?.nodeId ?? def.root, socket = boundary?.portId ?? port.id;
        outputs.set(port.id, inner.sources.get(child)?.get(socket) ?? { id: inner.mapped.get(child), port: socket });
      }
      sources.set(item.id, outputs);
      nodes.push(...inner.nodes);
      edges.push(...inner.edges);
      const inputs = new Map();
      for (const { key, nodeId, portId, factor } of def.bindings) {
        const child = byId(def.graph, nodeId);
        if (!inputs.has(key)) inputs.set(key, []);
        const ends = inner.targets.get(nodeId)?.get(portId) ?? [{ id: inner.mapped.get(nodeId), port: portId }];
        for (const end of ends) inputs.get(key).push({ ...end, factor: (factor ?? 1) * (end.factor ?? 1) });
        if (factor !== undefined && (!Number.isFinite(factor) || typeof child.data[portId] !== 'number')) throw new Error('Invalid workflow scale');
      }
      targets.set(item.id, inputs);
    }
    for (const edge of graph.edges) {
      const source = sources.get(edge.sourceNodeId)?.get(edge.sourcePortId);
      const sourceNodeId = source?.id ?? mapped.get(edge.sourceNodeId);
      const sourcePortId = source?.port ?? edge.sourcePortId;
      if (!sourceNodeId || !mapped.has(edge.targetNodeId)) throw new Error('Broken workflow connection');
      const output = byId(graph, edge.sourceNodeId);
      if (!output.outputs?.some(port => port.id === edge.sourcePortId)) throw new Error('Missing workflow output ' + edge.sourcePortId);
      const wrapper = targets.get(edge.targetNodeId);
      const ends = wrapper ? wrapper.get(edge.targetPortId) : [{ id: mapped.get(edge.targetNodeId), port: edge.targetPortId }];
      if (!ends?.length) throw new Error('Disconnect the external input before hiding ' + edge.targetPortId);
      for (const { id, port, factor = 1 } of ends) {
        if (factor !== 1) {
          if (output.kind !== 'geometry.value.float' || !Number.isFinite(output.data.value)) throw new Error('Scaled inputs require a numeric value node');
          const target = byId({ nodes }, id);
          target.data = { ...target.data, [port]: scaled(output.data.value, factor) };
        } else edges.push({ ...edge, id: 'wire-' + (++serial), sourceNodeId, sourcePortId, targetNodeId: id, targetPortId: port });
      }
    }
    return { nodes, edges, targets, sources, mapped };
  }
  const { nodes, edges } = expand(document, [], []);
  return { document: { ...document, nodes, edges }, ids };
}
