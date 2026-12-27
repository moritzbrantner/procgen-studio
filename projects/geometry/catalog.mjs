// Node templates for the Geometry project, built from Asset Tooling's Geometry Nodes library listing
// (geometry-nodes-library-v1, listGeometryNodeGroups). Pure: shared by the adapter, the browser editor and the host
// tests. The library, its groups, their interfaces and every run belong to Asset Tooling; this module turns interfaces
// into palette templates, typed ports and inspector fields, reports interface drift in saved graphs, and builds the
// request one node sends to runGeometryNodeGroup.

import house from './house.list.json' with { type: 'json' };
import { expandModules, isModule } from './modules.mjs';
export { expandModules, isModule };
export const listingSchema = 'geometry-nodes-library-v1';
export const libraryKey = '$library';
export const groupKindPrefix = 'geometry-nodes.group.';
export const starterKind = 'geometry.starter';
export const valueKindPrefix = 'geometry.value.';
const category = 'Geometry Nodes library';
/** Palette sections of the producer's steps that are not node groups, by the family the listing gives them. */
const familyCategories = { techniques: 'Surface and mesh techniques', world_sources: 'World assets', mesh_operations: 'Mesh operations', materials: 'Materials', shading: 'Materials' };

/**
 * The kinds of what an edge carries as files (asset-tooling#1106): one geometry component, `any` for every component, or
 * `material` (asset-tooling#1309), which is the kind of a MATERIAL socket and of no geometry.
 */
export const geometryKinds = ['mesh', 'curve', 'points', 'instances', 'any', 'material'];
const literal = value => ({ kind: 'literal', value });
/**
 * Geometry crosses edges as a tagged object. Graphs saved before sockets had kinds carry this untyped port type on every
 * geometry port; upgradeGeometryDocument types them from the library.
 */
export const untypedGeometryType = { kind: 'object', properties: { kind: { type: literal('geometry') } } };
/**
 * The producer's accept rule (asset-tooling geometryKindAccepts): equal kinds, `any` on either side, or instances into a
 * mesh input (an input realizes them). A material feeds a material and nothing else, `any` included. The browser editor
 * applies it through the port types below; headless compilation calls the producer's own function.
 * test/geometry.integration.mjs checks that all three agree on every pair.
 */
export const geometryKindAccepts = (input, output) => input === 'material' || output === 'material' ? input === output
  : input === 'any' || output === 'any' || input === output || (input === 'mesh' && output === 'instances');
/**
 * The port type of a geometry or material socket of a kind. An output carries its kind as a literal, or `any`, which
 * every geometry input accepts (the producer checks its content when it runs). An input admits the kinds it accepts:
 * `any` admits every geometry, and `mesh` also admits instances. A material has a tag of its own, so it fits no geometry
 * port. The editor's type check therefore applies the producer's rule.
 */
export function geometryPortType(kind, direction) {
  if (kind === 'material') return { kind: 'object', properties: { kind: { type: literal('material') } } };
  const accepted = direction === 'output' ? (kind === 'any' ? { kind: 'any' } : literal(kind))
    : kind === 'any' ? { kind: 'unknown' }
      : { kind: 'union', types: geometryKinds.filter(output => output !== 'any' && geometryKindAccepts(kind, output)).map(literal) };
  return { kind: 'object', properties: { kind: { type: literal('geometry') }, geometryKind: { type: accepted } } };
}
/** The editor shows the part after the dot as the port's type. */
export const geometryBadge = kind => kind === 'material' ? 'shader · material' : `geometry · ${kind}`;
const portTag = port => port?.type?.kind === 'object' ? port.type.properties?.kind?.type?.value : undefined;
/** Whether a port carries geometry, typed or saved before kinds; value ports are never objects. */
export const isGeometryPort = port => portTag(port) === 'geometry';
/** Whether a port carries another node's output files, a geometry or a material, and so has no inspector field. */
const isFilePort = port => isGeometryPort(port) || portTag(port) === 'material';
/** Whether a socket takes or gives files, not a value. */
export const isFileSocket = socket => socket.type === 'GEOMETRY' || socket.type === 'MATERIAL';
/** A file socket's kind; a geometry listed from before kinds (asset-tooling#1106) has none, which means `any`. */
export const socketGeometryKind = socket => socket.type === 'MATERIAL' ? 'material' : socket.geometryKind ?? 'any';
const numberList = { kind: 'array', element: { kind: 'number' } };
/** Port types of the value sockets a group can expose, with the Studio inspector field that edits each. */
export const socketTypes = {
  GEOMETRY: { badge: 'geometry' },
  MATERIAL: { badge: 'shader · material' },
  FLOAT: { type: { kind: 'number' }, badge: 'float', field: 'number' },
  INT: { type: { kind: 'number' }, badge: 'integer', field: 'number' },
  BOOLEAN: { type: { kind: 'boolean' }, badge: 'boolean', field: 'boolean' },
  VECTOR: { type: numberList, badge: 'vector', field: 'json' },
  RGBA: { type: numberList, badge: 'colour', field: 'json' },
  STRING: { type: { kind: 'string' }, badge: 'text', field: 'text' },
};

/**
 * Starter geometry: committed geometry in the producer's interchange (a GLB, plus a sidecar for curves) for inputs the
 * library has no group to make, such as a cutter block. The files are under fixtures/, generated by
 * fixtures/generate.mjs with the producer's own sidecar writer. `kind` is the geometry kind each file holds.
 */
export const starterGeometry = [
  { value: 'arch-curve', label: 'Arch curve (Catmull-Rom, 7 control points)', kind: 'curve', glb: 'arch-curve.glb', sidecar: 'arch-curve.geometry.json' },
  { value: 'cutter-block', label: 'Cutter block (mesh, 2.3 × 1.6 × 2 m)', kind: 'mesh', glb: 'cutter-block.glb' },
];

export function starterEntry(value) {
  if (typeof value === 'string' && /^blend-[a-f0-9]{64}$/.test(value)) {
    return { value, label: 'Imported Blender mesh', kind: 'mesh', glb: value + '.glb', hash: value.slice(6) };
  }
  return starterGeometry.find(item => item.value === value);
}

const valueNodes = [
  { type: 'FLOAT', label: 'Number', defaultValue: 0 },
  { type: 'INT', label: 'Integer', defaultValue: 0 },
  { type: 'BOOLEAN', label: 'Boolean', defaultValue: false },
  { type: 'VECTOR', label: 'Vector', defaultValue: [0, 0, 0] },
  { type: 'RGBA', label: 'Colour', defaultValue: [1, 1, 1, 1] },
  { type: 'STRING', label: 'Text', defaultValue: '' },
];

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const slug = (name, separator) => name.toLowerCase().replace(/[^a-z0-9]+/g, separator).replace(new RegExp(`^\\${separator}+|\\${separator}+$`, 'g'), '');

/** The port ID and data path of a socket: `Instance Scale` → `instance_scale`. */
export function socketKey(name) {
  const key = slug(name, '_') || 'socket';
  return /^[0-9]/.test(key) ? 's_' + key : key;
}

/** The output file stem Asset Tooling writes for a socket: `Instance Scale` → `instance-scale` (`.glb`, `.geometry.json`). */
export const outputStem = name => slug(name, '-') || 'output';

export const groupKind = name => groupKindPrefix + (slug(name, '-') || 'group');
const valueKind = type => valueKindPrefix + type.toLowerCase();
const describeType = socket => socketTypes[socket.type]?.badge ?? String(socket.type).toLowerCase();
const show = value => JSON.stringify(value);

function port(socket) {
  const kind = isFileSocket(socket) ? socketGeometryKind(socket) : undefined;
  const type = kind ? geometryPortType(kind, socket.direction === 'output' ? 'output' : 'input') : socketTypes[socket.type].type;
  const badge = kind ? geometryBadge(kind) : socketTypes[socket.type].badge;
  return {
    id: socketKey(socket.name), label: socket.name, type, badge,
    // An input may stay unconnected: a value falls back to the node's setting, a geometry to empty geometry. A material
    // has nothing to fall back to, so it is needed.
    ...(socket.direction === 'output' || kind === 'material' ? {} : { optional: true }),
    ...(socket.description ? { description: socket.description } : {}),
  };
}

function vectorField(type) {
  return type === 'VECTOR' ? { renderer: 'xyz' } : type === 'RGBA' ? { renderer: 'rgba' } : {};
}

function field(socket, family, finishes) {
  const kind = socketTypes[socket.type].field;
  const finish = family === 'stock' && socket.name === 'Finish' && socket.type === 'INT' &&
    finishes.length && socket.max === finishes.length - 1;
  const advanced = ['Taper', 'Tile', 'Inset', 'Tolerance', 'Phase', 'Seed'].includes(socket.name);
  return {
    path: socketKey(socket.name), label: socket.name, kind, required: true, section: advanced ? 'Advanced' : 'Group inputs',
    ...vectorField(socket.type),
    ...(finish ? { renderer: 'stockFinish' } : {}),
    ...(!finish && ['number', 'boolean'].includes(kind) ? { inlinePort: { direction: 'input', id: socketKey(socket.name) } } : {}),
    ...(socket.type === 'INT' ? { integer: true } : {}),
    ...(socket.default === null || socket.default === undefined ? {} : { defaultValue: socket.default }),
    ...(kind === 'number' && Number.isFinite(socket.min) ? { min: socket.min } : {}),
    ...(kind === 'number' && Number.isFinite(socket.max) ? { max: socket.max } : {}),
    description: finish ? 'Stock material before surface treatments.' : [socket.description, socket.type === 'INT' ? 'A whole number.' : '',
      socket.type === 'VECTOR' || socket.type === 'RGBA' ? `A list of ${Array.isArray(socket.default) ? socket.default.length : socket.type === 'RGBA' ? 4 : 3} numbers.` : ''].filter(Boolean).join(' '),
  };
}

/** Why Studio cannot offer a group, beyond the producer's own diagnostics (empty when it can). */
function studioDiagnostics(group) {
  const problems = [];
  for (const [side, sockets] of [['input', group.inputs], ['output', group.outputs]]) {
    const keys = new Map();
    for (const socket of sockets) {
      if (!socketTypes[socket.type]) problems.push(`${side} socket '${socket.name}' has unsupported type ${socket.type}`);
      if (socket.type === 'GEOMETRY' && (socket.geometryKind === 'material' || !geometryKinds.includes(socketGeometryKind(socket)))) {
        problems.push(`${side} socket '${socket.name}' has unknown geometry kind ${show(socket.geometryKind)}`);
      }
      if (side === 'output' && !isFileSocket(socket)) problems.push(`output socket '${socket.name}' is ${socket.type}, not geometry or a material`);
      const key = socketKey(socket.name);
      if (keys.has(key)) problems.push(`${side} sockets '${keys.get(key)}' and '${socket.name}' both become the port ${key}`);
      keys.set(key, socket.name);
      if (side === 'input' && key === libraryKey) problems.push(`input socket '${socket.name}' collides with Studio's library record`);
    }
  }
  const stems = group.outputs.map(socket => outputStem(socket.name));
  if (new Set(stems).size !== stems.length) problems.push('two outputs write the same file');
  return problems;
}

function checkListing(listing) {
  if (!isObject(listing) || listing.schema !== listingSchema || !isObject(listing.library) || !Array.isArray(listing.groups)) {
    throw new Error(`Expected a ${listingSchema} listing of Asset Tooling's Geometry Nodes library`);
  }
  const { id, version, sha256 } = listing.library;
  if (typeof id !== 'string' || !Number.isSafeInteger(version) || typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) {
    throw new Error('The Geometry Nodes library listing has no valid identity (id, version, sha256)');
  }
  for (const group of listing.groups) {
    if (!isObject(group) || typeof group.name !== 'string' || !group.name || !Array.isArray(group.inputs) || !Array.isArray(group.outputs) ||
        typeof group.supported !== 'boolean' || !Array.isArray(group.diagnostics)) {
      throw new Error('The Geometry Nodes library listing has an invalid group');
    }
    for (const socket of [...group.inputs, ...group.outputs]) {
      if (!isObject(socket) || typeof socket.name !== 'string' || !socket.name || typeof socket.type !== 'string') {
        throw new Error(`The group '${group.name}' has an invalid socket`);
      }
    }
  }
}

/**
 * The project's catalog from a library listing: one palette template per group that can run, the starter geometry
 * and value nodes. A group the producer marks unsupported, or whose sockets Studio cannot type, is left out of the
 * palette and listed in `unsupported` with every diagnostic, so it is reported rather than dropped.
 */
export function createGeometryCatalog(listing, finishes = []) {
  checkListing(listing);
  const library = { id: listing.library.id, version: listing.library.version, sha256: listing.library.sha256 };
  const templates = [];
  const groups = [];
  const unsupported = [];
  const kinds = new Set();
  for (const group of listing.groups) {
    if (group.role === "block") continue;
    const kind = groupKind(group.name);
    const diagnostics = [...(group.supported ? [] : group.diagnostics.length ? group.diagnostics : ['the producer marks it unsupported']),
      ...studioDiagnostics(group), ...(kinds.has(kind) ? [`another group already uses the node kind ${kind}`] : [])];
    kinds.add(kind);
    if (diagnostics.length) { unsupported.push({ name: group.name, kind, diagnostics: [...new Set(diagnostics)] }); continue; }
    const values = group.inputs.filter(socket => !isFileSocket(socket));
    // `sha256` is the whole library's, which every new group changes; `digest` is this group's own.
    const data = { [libraryKey]: group.digest ? { ...library, digest: group.digest } : library };
    for (const socket of values) if (socket.default !== null && socket.default !== undefined) data[socketKey(socket.name)] = socket.default;
    templates.push({
      id: kind, kind, label: group.name, category: Object.hasOwn(familyCategories, group.family) ? familyCategories[group.family] : category, description: group.description, data,
      inputs: group.inputs.map(port), outputs: group.outputs.map(socket => port({ ...socket, direction: 'output' })),
      inspectorFields: values.map(socket => field(socket, group.family, finishes)),
    });
    groups.push({ kind, family: group.family, name: group.name, inputs: group.inputs, outputs: group.outputs });
  }
  templates.push({
    id: starterKind, kind: starterKind, label: 'Starter geometry', category: 'Geometry input',
    description: 'Committed geometry in the producer\'s interchange (GLB, plus a sidecar for curves) to feed into the library groups.',
    // The kind depends on the file chosen, so the port is `any`; compilation checks the chosen file's kind on every edge.
    data: { geometry: starterGeometry[0].value }, inputs: [],
    outputs: [{ id: 'geometry', label: 'Geometry', type: geometryPortType('any', 'output'), badge: geometryBadge('any') }],
    inspectorFields: [{ path: 'geometry', label: 'Geometry', kind: 'select', inlinePort: { direction: 'output', id: 'geometry' }, required: true, defaultValue: starterGeometry[0].value,
      options: starterGeometry.map(({ value, label }) => ({ value, label })),
      description: 'Committed geometry files for inputs the library has no group to make, such as a cutter block. ' +
        'The connected inputs must accept the chosen file\'s kind (the arch is a curve, the block a mesh).' }],
  });
  for (const value of valueNodes) {
    const { type, badge, field: kind } = socketTypes[value.type];
    templates.push({
      id: valueKind(value.type), kind: valueKind(value.type), label: value.label, category: 'Values',
      description: `A ${badge} for one or more group inputs of that type.`, data: { value: value.defaultValue }, inputs: [],
      outputs: [{ id: 'value', label: value.label, type, badge }],
      inspectorFields: [{ path: 'value', label: value.label, kind, required: true, defaultValue: value.defaultValue, ...vectorField(value.type),
        ...(['number', 'boolean'].includes(kind) ? { inlinePort: { direction: 'output', id: 'value' } } : {}),
        ...(value.type === 'INT' ? { integer: true } : {}) }],
    });
  }
  return { library, blenderVersion: listing.blenderVersion, templates, groups, unsupported, finishes };
}

const portSignature = port => JSON.stringify([port.label, port.badge, port.type]);

/**
 * Compare a saved graph with the current library. `errors` are changes that stop the graph from running: a group
 * removed from the library or now unsupported, an input or output added, removed or retyped, or a setting without a
 * socket. `notices` record a group whose own digest, or a library whose version, differs while the interface is the same.
 * A graph saved before Studio kept the group's digest is compared by the whole library's. Every
 * message names the node and keeps the saved value in view; nothing is changed or dropped.
 */
export function reviewGeometryDocument(document, catalog) {
  const errors = [], notices = [];
  const templates = new Map(catalog.templates.map(template => [template.kind, template]));
  const unsupported = new Map(catalog.unsupported.map(entry => [entry.kind, entry]));
  const { library } = catalog;
  for (const node of document?.nodes ?? []) {
    if (typeof node?.kind !== 'string' || !node.kind.startsWith(groupKindPrefix)) continue;
    const name = `${node.label ?? node.kind} (${node.id})`;
    const saved = isObject(node.data) ? node.data : {};
    const values = Object.entries(saved).filter(([key]) => key !== libraryKey);
    const kept = values.length ? ` Its saved settings are kept in the file: ${values.map(([key, value]) => `${key} = ${show(value)}`).join(', ')}.` : '';
    if (unsupported.has(node.kind)) {
      errors.push(`${name}: the library group can no longer run in Studio: ${unsupported.get(node.kind).diagnostics.join('; ')}.${kept}`);
      continue;
    }
    const template = templates.get(node.kind);
    if (!template) {
      errors.push(`${name}: the Geometry Nodes library no longer has this group.${kept}`);
      continue;
    }
    const changes = [];
    const reported = new Set();
    for (const side of ['inputs', 'outputs']) {
      const label = side === 'inputs' ? 'input' : 'output';
      const current = new Map(template[side].map(port => [port.id, port]));
      const before = new Map((node[side] ?? []).map(port => [port.id, port]));
      for (const [id, port] of before) {
        const now = current.get(id);
        const value = side === 'inputs' && Object.hasOwn(saved, id) ? ` (saved value ${show(saved[id])} kept in the file)` : '';
        if (value && (!now || portSignature(now) !== portSignature(port))) reported.add(id);
        if (!now) changes.push(`${label} '${port.label ?? id}' (${port.badge ?? 'unknown type'}) was removed${value}`);
        else if (portSignature(now) !== portSignature(port)) {
          changes.push(`${label} '${port.label ?? id}' changed from ${port.badge ?? 'unknown type'} to ${now.badge}${now.label !== port.label ? ` and is now called '${now.label}'` : ''}${value}`);
        }
      }
      for (const [id, port] of current) {
        if (!before.has(id)) {
          const fieldInfo = template.inspectorFields.find(item => item.path === id);
          changes.push(`${label} '${port.label}' (${port.badge}${fieldInfo && fieldInfo.defaultValue !== undefined ? `, default ${show(fieldInfo.defaultValue)}` : ''}) was added`);
        }
      }
    }
    const inputs = new Set(template.inputs.filter(port => !isFilePort(port)).map(port => port.id));
    for (const [key, value] of values) {
      if (!inputs.has(key) && !reported.has(key)) changes.push(`the setting ${key} = ${show(value)} has no input socket`);
    }
    if (changes.length) {
      errors.push(`${name}: the library group's interface changed since this graph was saved: ${changes.join('; ')}. Replace the node from the palette and re-enter the values you want to keep.`);
    }
    const was = isObject(saved[libraryKey]) ? saved[libraryKey] : undefined;
    if (!was) {
      notices.push(`${name}: saved without a library record; it runs against ${library.id} v${library.version} (${library.sha256.slice(0, 12)}).`);
      continue;
    }
    const now = template.data[libraryKey];
    const [before, after] = was.digest && now.digest ? [was.digest, now.digest] : [was.sha256, now.sha256];
    if (before !== after || was.version !== now.version || was.id !== now.id) {
      notices.push(`${name}: saved against ${was.id} v${was.version} (${String(before).slice(0, 12)}); the library is now ${now.id} v${now.version} (${after.slice(0, 12)}).` +
        (changes.length ? '' : ' The group\'s interface is unchanged, but its geometry may differ.'));
    }
  }
  return { errors, notices };
}

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The saved graph of a list: `{ id, name, exportedAt, nodes: [{ id, group, label?, x, y, settings? }], connections:
 * [["node.output", "node.input"]] }`. Every node is its library group as the palette adds it today, with the list's
 * settings on top of the group's defaults. A group, setting, node or port the library or the list does not have is an
 * error that names it, and so is a connection the geometry kinds refuse.
 */
export function graphFromList(list, catalog) {
  const nodes = list.nodes.map(({ id, group, label, x, y, settings = {} }) => {
    const template = catalog.templates.find(item => item.kind === groupKind(group));
    if (!template) throw new Error(`${id}: the Geometry Nodes library has no group ${group} that Studio can run`);
    const known = Object.keys(template.data).filter(key => key !== libraryKey);
    for (const key of Object.keys(settings)) if (!known.includes(key)) throw new Error(`${id}: ${group} has no setting ${key}; it has ${known.join(', ')}`);
    return { id, kind: template.kind, label: label ?? template.label, x, y, inputs: structuredClone(template.inputs), outputs: structuredClone(template.outputs),
      data: { ...structuredClone(template.data), ...settings } };
  });
  if (new Set(nodes.map(node => node.id)).size !== nodes.length) throw new Error('The list names two nodes alike');
  const port = (end, side) => {
    const at = end.lastIndexOf('.'), id = end.slice(0, at), name = end.slice(at + 1);
    const node = nodes.find(item => item.id === id);
    if (!node) throw new Error(`The list has no node ${id} for the connection ${end}`);
    if (!node[side].some(item => item.id === name)) throw new Error(`${id} has no ${side === 'inputs' ? 'input' : 'output'} ${name}; it has ${node[side].map(item => item.id).join(', ')}`);
    return [id, name];
  };
  const edges = list.connections.map(([from, to]) => {
    const [sourceNodeId, sourcePortId] = port(from, 'outputs'), [targetNodeId, targetPortId] = port(to, 'inputs');
    return { id: `${from}-${to}`.replace(/[^A-Za-z0-9_-]+/g, '-'), sourceNodeId, sourcePortId, targetNodeId, targetPortId };
  });
  const document = { nodes, edges };
  const refused = geometryConnectionErrors(document, catalog);
  if (refused.length) throw new Error(refused.join('\n'));
  return { format: '@moritzbrantner/workflow-editor/document', version: 1, exportedAt: list.exportedAt, document, documentId: list.id, documentName: list.name };
}

/**
 * A copy of `document` in which the node `id` is the library group `kind` as the palette would add it today: its
 * current ports, defaults and library record, with the old node's settings (`to.keep`) and then `to.settings` on top.
 * Place, id and label stay unless `to.id` or `to.label` say otherwise. A connection stays on the port with the same ID, or moves to the one `to.ports` names for
 * it; one that would be lost, or that the kinds refuse, is an error, and so is a setting the group has no input for.
 * This is how a saved graph changes over from an external tool's node to our own (asset-tooling docs/oracle-parity.md).
 */
export function replaceGeometryNode(document, catalog, id, kind, to = {}) {
  const template = catalog.templates.find(item => item.kind === kind && kind.startsWith(groupKindPrefix));
  if (!template) throw new Error(`The Geometry Nodes library has no group ${kind} that Studio can run`);
  const old = (document?.nodes ?? []).find(node => node.id === id);
  if (!old) throw new Error(`The graph has no node ${id}`);
  const newId = to.id ?? id;
  if (newId !== id && document.nodes.some(node => node.id === newId)) throw new Error(`The graph already has a node ${newId}`);
  const values = new Set(template.inputs.filter(port => !isFilePort(port)).map(port => port.id));
  // `to.keep` carries every setting of the old node over, for the same group at a newer library: all of them or none.
  const kept = to.keep ? Object.fromEntries(Object.entries(isObject(old.data) ? old.data : {}).filter(([key]) => key !== libraryKey)) : {};
  for (const key of Object.keys({ ...kept, ...to.settings })) {
    if (!values.has(key)) throw new Error(`${template.label} has no input ${key}; it has ${[...values].join(', ')}`);
  }
  const made = { id: newId, kind, label: to.label ?? (old.label === catalog.templates.find(item => item.kind === old.kind)?.label ? template.label : old.label),
    data: { ...structuredClone(template.data), ...structuredClone(kept), ...to.settings }, inputs: structuredClone(template.inputs), outputs: structuredClone(template.outputs) };
  // The old node's key order, so a diff shows the node and not a reshuffle.
  const node = Object.fromEntries([...Object.keys(old), ...Object.keys(made)].filter((key, index, all) => all.indexOf(key) === index)
    .map(key => [key, Object.hasOwn(made, key) ? made[key] : old[key]]));
  const ends = [['sourceNodeId', 'sourcePortId', 'outputs'], ['targetNodeId', 'targetPortId', 'inputs']];
  const edges = (document.edges ?? []).map(edge => {
    let moved = edge;
    for (const [nodeKey, portKey, side] of ends) {
      if (edge[nodeKey] !== id) continue;
      const port = to.ports?.[edge[portKey]] ?? edge[portKey];
      if (!template[side].some(item => item.id === port)) {
        throw new Error(`${template.label} has no ${side === 'inputs' ? 'input' : 'output'} ${port} for the connection ${edge.id}; name one of ${template[side].map(item => item.id).join(', ')} for ${edge[portKey]}`);
      }
      moved = { ...moved, [nodeKey]: newId, [portKey]: port };
    }
    return moved;
  });
  const replaced = { ...document, nodes: document.nodes.map(item => item === old ? node : item), edges };
  // Only what the replacement broke: a graph may hold an older refused connection, which is not this change's to judge.
  const before = geometryConnectionErrors(document, catalog);
  const refused = geometryConnectionErrors(replaced, catalog).filter(message => !before.includes(message));
  if (refused.length) throw new Error(refused.join('\n'));
  return replaced;
}

/**
 * Type the geometry ports of a graph saved before sockets had kinds. A saved geometry port with the untyped port type
 * takes the type and badge of the current template's port with the same ID and label when that port is geometry too;
 * anything else is left for reviewGeometryDocument to report. Returns the input document itself when nothing was
 * untyped, otherwise a copy, with one notice per migrated node. Typing a port is not an interface change: the socket
 * is the same, the library only says now which geometry it takes.
 */
export function upgradeGeometryDocument(document, catalog) {
  const templates = new Map(catalog.templates.map(template => [template.kind, template]));
  const notices = [];
  let changed = false;
  const nodes = (document?.nodes ?? []).map(node => {
    const template = templates.get(node?.kind);
    if (!template) return node;
    const typed = [];
    const upgrade = side => (node[side] ?? []).map(port => {
      const now = template[side].find(item => item.id === port?.id);
      if (!now || !isGeometryPort(now) || now.label !== port.label || port.badge !== 'geometry' || !sameJson(port.type, untypedGeometryType)) return port;
      typed.push(`${side === 'inputs' ? 'input' : 'output'} '${port.label}' is ${now.badge.replace('geometry · ', '')}`);
      return { ...port, type: now.type, badge: now.badge };
    });
    const inputs = upgrade('inputs'), outputs = upgrade('outputs');
    if (!typed.length) return node;
    changed = true;
    notices.push(`${node.label ?? node.kind} (${node.id}): saved before geometry ports had kinds; its geometry ports now take the library's kinds: ${typed.join(', ')}. Save the graph to keep them.`);
    return { ...node, inputs, outputs };
  });
  return changed ? { document: { ...document, nodes }, notices } : { document, notices };
}

/**
 * Geometry connections whose kinds do not fit: the source's kind (a starter's chosen file, or the output port's
 * socket) against the target input's kind by `accepts(input, output)`, which is the producer's geometryKindAccepts
 * when it is available. Each message names both ports and their kinds. An `any` output is accepted here and checked by
 * the producer when it runs.
 */
export function geometryConnectionErrors(document, catalog, accepts = geometryKindAccepts) {
  const nodes = new Map((document?.nodes ?? []).map(node => [node.id, node]));
  const groups = new Map(catalog.groups.map(group => [group.kind, group]));
  const socketKind = (node, side, portId) => {
    const sockets = groups.get(node?.kind)?.[side];
    const socket = sockets?.find(item => isFileSocket(item) && socketKey(item.name) === portId);
    return socket ? socketGeometryKind(socket) : undefined;
  };
  const errors = [];
  for (const edge of document?.edges ?? []) {
    const source = nodes.get(edge.sourceNodeId), target = nodes.get(edge.targetNodeId);
    const input = socketKind(target, 'inputs', edge.targetPortId);
    if (!input) continue;
    const starter = source?.kind === starterKind ? starterEntry(source.data?.geometry) : undefined;
    const output = starter ? starter.kind : socketKind(source, 'outputs', edge.sourcePortId);
    if (!output || accepts(input, output)) continue;
    const from = starter ? `${source.label ?? source.kind} (${source.id}) → Geometry (${starter.label}: ${output})`
      : `${source.label ?? source.kind} (${source.id}) → ${source.outputs?.find(port => port.id === edge.sourcePortId)?.label ?? edge.sourcePortId} (${geometryBadge(output)})`;
    const to = `${target.label ?? target.kind} (${target.id}) → ${target.inputs?.find(port => port.id === edge.targetPortId)?.label ?? edge.targetPortId} (${geometryBadge(input)})`;
    errors.push(`Incompatible geometry connection: ${from} cannot feed ${to}, which takes ${input === 'material' ? 'a material' : `${input} geometry`}.`);
  }
  return errors;
}

/** The catalog-wide notices: groups of the library that are not in the palette, and why. */
export const catalogNotices = catalog => catalog.unsupported.map(entry =>
  `Not in the palette: the library group '${entry.name}' cannot run in Studio: ${entry.diagnostics.join('; ')}.`);

/**
 * The runGeometryNodeGroup request of one group node: every value input from a connected value node or the node's own
 * setting (in the group's socket order), and every geometry and material input from the connected node's output files
 * (`null` when unconnected, which the producer treats as empty geometry and refuses for a material).
 */
export function groupRequest(group, node, inputs = {}, blenderVersion) {
  const data = isObject(node.data) ? node.data : {};
  const values = {}, geometry = {};
  for (const socket of group.inputs) {
    const key = socketKey(socket.name);
    if (isFileSocket(socket)) {
      const given = inputs[key], kind = socket.type === 'MATERIAL' ? 'material' : 'geometry';
      if (given === undefined || given === null) { geometry[socket.name] = null; continue; }
      if (!isObject(given) || given.kind !== kind || typeof given.glb !== 'string') {
        throw new Error(`${node.label ?? node.id}: input '${socket.name}' expects ${kind === 'material' ? 'a material' : 'geometry'}`);
      }
      geometry[socket.name] = { glb: given.glb, ...(given.sidecar ? { sidecar: given.sidecar } : {}) };
    } else if (Object.hasOwn(inputs, key)) {
      values[socket.name] = inputs[key];
    } else if (Object.hasOwn(data, key)) {
      values[socket.name] = data[key];
    }
  }
  return { schemaVersion: 1, group: group.name, values, geometry, ...(blenderVersion ? { blenderVersion } : {}) };
}

/** The catalog as the browser editor's module source (see src/author.mjs `catalogSource`). */
export function geometryCatalogSource(catalog, catalogModule) {
  const embedded = JSON.stringify({ library: catalog.library, templates: catalog.templates, groups: catalog.groups, unsupported: catalog.unsupported });
  return `import { expandModules, isModule, graphFromList, catalogNotices, geometryConnectionErrors, groupKindPrefix, reviewGeometryDocument, upgradeGeometryDocument } from ${JSON.stringify(catalogModule)};
const catalog = ${embedded};
export const stockFinishes = ${JSON.stringify(catalog.finishes ?? [])};
export const houseParts = () => graphFromList(${JSON.stringify(house)}, catalog).document;
export const familyGraph = list => graphFromList(list, catalog);
export const nodeTemplates = catalog.templates;
export const nodeKinds = nodeTemplates.map(template => template.kind);
// A saved group node whose group left the library still opens, so its drift can be reported with its values.
export const knownKind = kind => isModule({kind}) || nodeKinds.includes(kind) || kind.startsWith(groupKindPrefix);
// The editor upgrades an opened document, then reviews the upgraded one: the review shows the upgrade's notices.
const upgraded = new WeakMap();
export const upgradeDocument = document => {
  const result = upgradeGeometryDocument(document, catalog);
  if (result.notices.length) upgraded.set(result.document, result.notices);
  return result.document;
};
export const reviewDocument = document => {
  document = expandModules(document).document;
  const { errors, notices } = reviewGeometryDocument(document, catalog);
  return [...errors, ...geometryConnectionErrors(document, catalog), ...(upgraded.get(document) ?? []), ...notices, ...catalogNotices(catalog)];
};`;
}
