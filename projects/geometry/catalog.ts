// Node templates for the Geometry project, built from Asset Tooling's Geometry Nodes library listing
// (geometry-nodes-library-v1, listGeometryNodeGroups). Pure: shared by the adapter, the browser editor and the host
// tests. The library, its groups, their interfaces and every run belong to Asset Tooling; this module turns interfaces
// into palette templates, typed ports and inspector fields, reports interface drift in saved graphs, and builds the
// request one node sends to runGeometryNodeGroup.

import house from './house.list.json' with { type: 'json' };
import type { WorkflowEditorPortType } from '@moritzbrantner/workflow-editor/core';
import { isRecord, type WorkflowDocument, type WorkflowEdge, type WorkflowFile, type WorkflowNode, type WorkflowPort } from '../../src/project.ts';
import type { GeometryKind, GeometryRequest, Library, ListedGroup, Listing, Socket, SocketValue } from './contract.ts';
import type { PartList } from './family-document.ts';
import { expandModules, isModule, type NodeTemplate } from './modules.ts';
export { expandModules, isModule };
export const listingSchema = 'geometry-nodes-library-v1';
export const libraryKey = '$library';
export const groupKindPrefix = 'geometry-nodes.group.';
export const starterKind = 'geometry.starter';
export const valueKindPrefix = 'geometry.value.';
const category = 'Geometry Nodes library';
/** Palette sections of the producer's steps that are not node groups, by the family the listing gives them. */
const familyCategories: Record<string, string> = { techniques: 'Surface and mesh techniques', world_sources: 'World assets', mesh_operations: 'Mesh operations', materials: 'Materials', shading: 'Materials' };

type PortType = WorkflowEditorPortType;
type Field = NonNullable<NodeTemplate['inspectorFields']>[number];
type Data = Record<string, unknown>;
/** A palette entry of this project. Every one has its ports, its data and its inspector fields, even when empty. */
export type Template = NodeTemplate & { kind: string; inputs: WorkflowPort[]; outputs: WorkflowPort[]; data: Data; inspectorFields: Field[] };
export type Group = { kind: string; family: string; name: string; inputs: Socket[]; outputs: Socket[] };
/** A stock material for the finish menu. */
export type Finish = { name: string; colour: string };
/** The library record a node keeps: which library its settings were made for. */
type LibraryRecord = Library & { digest?: string };
export type GeometryCatalog = {
  library: Library;
  blenderVersion: string;
  templates: Template[];
  groups: Group[];
  unsupported: { name: string; kind: string; diagnostics: string[] }[];
  finishes: Finish[];
};
/** The parts of a catalog the graph checks read. The browser editor's copy has no Blender version. */
type CatalogView = Pick<GeometryCatalog, 'library' | 'templates' | 'groups' | 'unsupported'>;
type Accepts = (input: GeometryKind, output: GeometryKind) => boolean;
const sides = ['inputs', 'outputs'] as const;
type Side = (typeof sides)[number];

/**
 * The kinds of what an edge carries as files (asset-tooling#1106): one geometry component, `any` for every component, or
 * `material` (asset-tooling#1309), which is the kind of a MATERIAL socket and of no geometry.
 */
export const geometryKinds: readonly GeometryKind[] = ['mesh', 'curve', 'points', 'instances', 'any', 'material'];
const literal = (value: string): PortType => ({ kind: 'literal', value });
/**
 * Geometry crosses edges as a tagged object. Graphs saved before sockets had kinds carry this untyped port type on every
 * geometry port; upgradeGeometryDocument types them from the library.
 */
export const untypedGeometryType: PortType = { kind: 'object', properties: { kind: { type: literal('geometry') } } };
/**
 * The producer's accept rule (asset-tooling geometryKindAccepts): equal kinds, `any` on either side, or instances into a
 * mesh input (an input realizes them). A material feeds a material and nothing else, `any` included. The browser editor
 * applies it through the port types below; headless compilation calls the producer's own function.
 * test/geometry.integration.ts checks that all three agree on every pair.
 */
export const geometryKindAccepts: Accepts = (input, output) => input === 'material' || output === 'material' ? input === output
  : input === 'any' || output === 'any' || input === output || (input === 'mesh' && output === 'instances');
/**
 * The port type of a geometry or material socket of a kind. An output carries its kind as a literal, or `any`, which
 * every geometry input accepts (the producer checks its content when it runs). An input admits the kinds it accepts:
 * `any` admits every geometry, and `mesh` also admits instances. A material has a tag of its own, so it fits no geometry
 * port. The editor's type check therefore applies the producer's rule.
 */
export function geometryPortType(kind: GeometryKind, direction: 'input' | 'output'): Extract<PortType, { kind: 'object' }> {
  if (kind === 'material') return { kind: 'object', properties: { kind: { type: literal('material') } } };
  const accepted: PortType = direction === 'output' ? (kind === 'any' ? { kind: 'any' } : literal(kind))
    : kind === 'any' ? { kind: 'unknown' }
      : { kind: 'union', types: geometryKinds.filter(output => output !== 'any' && geometryKindAccepts(kind, output)).map(literal) };
  return { kind: 'object', properties: { kind: { type: literal('geometry') }, geometryKind: { type: accepted } } };
}
/** The editor shows the part after the dot as the port's type. */
export const geometryBadge = (kind: GeometryKind) => kind === 'material' ? 'shader · material' : `geometry · ${kind}`;
const portTag = (port: { type?: PortType } | undefined) => {
  const tag = port?.type?.kind === 'object' ? port.type.properties?.kind?.type : undefined;
  return tag?.kind === 'literal' ? tag.value : undefined;
};
/** Whether a port carries geometry, typed or saved before kinds; value ports are never objects. */
export const isGeometryPort = (port: { type?: PortType } | undefined) => portTag(port) === 'geometry';
/** Whether a port carries another node's output files, a geometry or a material, and so has no inspector field. */
const isFilePort = (port: WorkflowPort) => isGeometryPort(port) || portTag(port) === 'material';
/** Whether a socket takes or gives files, not a value. */
export const isFileSocket = (socket: Pick<Socket, 'type'>) => socket.type === 'GEOMETRY' || socket.type === 'MATERIAL';
/** A file socket's kind; a geometry listed from before kinds (asset-tooling#1106) has none, which means `any`. */
export const socketGeometryKind = (socket: Pick<Socket, 'type' | 'geometryKind'>): GeometryKind => socket.type === 'MATERIAL' ? 'material' : socket.geometryKind ?? 'any';
const numberList: PortType = { kind: 'array', element: { kind: 'number' } };
type ValueType = 'FLOAT' | 'INT' | 'BOOLEAN' | 'VECTOR' | 'RGBA' | 'STRING';
/** Port types of the value sockets a group can expose, with the Studio inspector field that edits each. */
type ValueSocket = { type: PortType; badge: string; field: 'number' | 'boolean' | 'json' | 'text' };
export const socketTypes: { GEOMETRY: { badge: string }; MATERIAL: { badge: string } } & Record<ValueType, ValueSocket> = {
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
 * fixtures/generate.ts with the producer's own sidecar writer. `kind` is the geometry kind each file holds.
 */
/** `hash` and `directory` belong to a mesh imported from Blender, which is kept beside the runs. */
export type StarterEntry = { value: string; label: string; kind: GeometryKind; glb: string; sidecar?: string; hash?: string; directory?: string };
const archCurve: StarterEntry = { value: 'arch-curve', label: 'Arch curve (Catmull-Rom, 7 control points)', kind: 'curve', glb: 'arch-curve.glb', sidecar: 'arch-curve.geometry.json' };
export const starterGeometry: readonly StarterEntry[] = [
  archCurve,
  { value: 'cutter-block', label: 'Cutter block (mesh, 2.3 × 1.6 × 2 m)', kind: 'mesh', glb: 'cutter-block.glb' },
];

export function starterEntry(value: unknown): StarterEntry | undefined {
  if (typeof value === 'string' && /^blend-[a-f0-9]{64}$/.test(value)) {
    return { value, label: 'Imported Blender mesh', kind: 'mesh', glb: value + '.glb', hash: value.slice(6) };
  }
  return starterGeometry.find(item => item.value === value);
}

const valueNodes: readonly { type: ValueType; label: string; defaultValue: SocketValue }[] = [
  { type: 'FLOAT', label: 'Number', defaultValue: 0 },
  { type: 'INT', label: 'Integer', defaultValue: 0 },
  { type: 'BOOLEAN', label: 'Boolean', defaultValue: false },
  { type: 'VECTOR', label: 'Vector', defaultValue: [0, 0, 0] },
  { type: 'RGBA', label: 'Colour', defaultValue: [1, 1, 1, 1] },
  { type: 'STRING', label: 'Text', defaultValue: '' },
];

const isObject = isRecord;
const slug = (name: string, separator: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, separator).replace(new RegExp(`^\\${separator}+|\\${separator}+$`, 'g'), '');

/** The port ID and data path of a socket: `Instance Scale` → `instance_scale`. */
export function socketKey(name: string): string {
  const key = slug(name, '_') || 'socket';
  return /^[0-9]/.test(key) ? 's_' + key : key;
}

/** The output file stem Asset Tooling writes for a socket: `Instance Scale` → `instance-scale` (`.glb`, `.geometry.json`). */
export const outputStem = (name: string) => slug(name, '-') || 'output';

export const groupKind = (name: string) => groupKindPrefix + (slug(name, '-') || 'group');
const valueKind = (type: ValueType) => valueKindPrefix + type.toLowerCase();
const show = (value: unknown) => JSON.stringify(value);
const isSocketType = (type: string): type is keyof typeof socketTypes => Object.hasOwn(socketTypes, type);
/** The value type of a socket. `studioDiagnostics` has already left out groups with any other. */
function valueSocket(socket: Socket): ValueSocket {
  if (!isSocketType(socket.type) || socket.type === 'GEOMETRY' || socket.type === 'MATERIAL') throw new Error(`The socket '${socket.name}' holds no value`);
  return socketTypes[socket.type];
}

function port(socket: Socket): WorkflowPort {
  const kind = isFileSocket(socket) ? socketGeometryKind(socket) : undefined;
  const type = kind ? geometryPortType(kind, socket.direction === 'output' ? 'output' : 'input') : valueSocket(socket).type;
  const badge = kind ? geometryBadge(kind) : valueSocket(socket).badge;
  return {
    id: socketKey(socket.name), label: socket.name, type, badge,
    // An input may stay unconnected: a value falls back to the node's setting, a geometry to empty geometry. A material
    // has nothing to fall back to, so it is needed.
    ...(socket.direction === 'output' || kind === 'material' ? {} : { optional: true }),
    ...(socket.description ? { description: socket.description } : {}),
  };
}

function vectorField(type: string) {
  return type === 'VECTOR' ? { renderer: 'xyz' } : type === 'RGBA' ? { renderer: 'rgba' } : {};
}

function field(socket: Socket, family: string, finishes: readonly Finish[]): Field {
  const { field: kind } = valueSocket(socket), { min, max } = socket;
  const finish = family === 'stock' && socket.name === 'Finish' && socket.type === 'INT' &&
    finishes.length > 0 && socket.max === finishes.length - 1;
  const advanced = ['Taper', 'Tile', 'Inset', 'Tolerance', 'Phase', 'Seed'].includes(socket.name);
  return {
    path: socketKey(socket.name), label: socket.name, kind, required: true, section: advanced ? 'Advanced' : 'Group inputs',
    ...vectorField(socket.type),
    ...(finish ? { renderer: 'stockFinish' } : {}),
    ...(!finish && ['number', 'boolean'].includes(kind) ? { inlinePort: { direction: 'input' as const, id: socketKey(socket.name) } } : {}),
    ...(socket.type === 'INT' ? { integer: true } : {}),
    ...(socket.default === null || socket.default === undefined ? {} : { defaultValue: socket.default }),
    ...(kind === 'number' && typeof min === 'number' && Number.isFinite(min) ? { min } : {}),
    ...(kind === 'number' && typeof max === 'number' && Number.isFinite(max) ? { max } : {}),
    description: finish ? 'Stock material before surface treatments.' : [socket.description, socket.type === 'INT' ? 'A whole number.' : '',
      socket.type === 'VECTOR' || socket.type === 'RGBA' ? `A list of ${Array.isArray(socket.default) ? socket.default.length : socket.type === 'RGBA' ? 4 : 3} numbers.` : ''].filter(Boolean).join(' '),
  };
}

/** Why Studio cannot offer a group, beyond the producer's own diagnostics (empty when it can). */
function studioDiagnostics(group: ListedGroup): string[] {
  const problems: string[] = [];
  for (const [side, sockets] of [['input', group.inputs], ['output', group.outputs]] as const) {
    const keys = new Map<string, string>();
    for (const socket of sockets) {
      if (!isSocketType(socket.type)) problems.push(`${side} socket '${socket.name}' has unsupported type ${socket.type}`);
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

function checkListing(listing: Listing) {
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
export function createGeometryCatalog(listing: Listing, finishes: Finish[] = []): GeometryCatalog {
  checkListing(listing);
  const library = { id: listing.library.id, version: listing.library.version, sha256: listing.library.sha256 };
  const templates: Template[] = [];
  const groups: Group[] = [];
  const unsupported: GeometryCatalog['unsupported'] = [];
  const kinds = new Set<string>();
  for (const group of listing.groups) {
    if (group.role === "block") continue;
    const kind = groupKind(group.name);
    const diagnostics = [...(group.supported ? [] : group.diagnostics.length ? group.diagnostics : ['the producer marks it unsupported']),
      ...studioDiagnostics(group), ...(kinds.has(kind) ? [`another group already uses the node kind ${kind}`] : [])];
    kinds.add(kind);
    if (diagnostics.length) { unsupported.push({ name: group.name, kind, diagnostics: [...new Set(diagnostics)] }); continue; }
    const values = group.inputs.filter(socket => !isFileSocket(socket));
    // `sha256` is the whole library's, which every new group changes; `digest` is this group's own.
    const data: Data = { [libraryKey]: group.digest ? { ...library, digest: group.digest } : library };
    for (const socket of values) if (socket.default !== null && socket.default !== undefined) data[socketKey(socket.name)] = socket.default;
    templates.push({
      id: kind, kind, label: group.name, category: (Object.hasOwn(familyCategories, group.family) ? familyCategories[group.family] : undefined) ?? category, description: group.description, data,
      inputs: group.inputs.map(port), outputs: group.outputs.map(socket => port({ ...socket, direction: 'output' })),
      inspectorFields: values.map(socket => field(socket, group.family, finishes)),
    });
    groups.push({ kind, family: group.family, name: group.name, inputs: group.inputs, outputs: group.outputs });
  }
  templates.push({
    id: starterKind, kind: starterKind, label: 'Starter geometry', category: 'Geometry input',
    description: 'Committed geometry in the producer\'s interchange (GLB, plus a sidecar for curves) to feed into the library groups.',
    // The kind depends on the file chosen, so the port is `any`; compilation checks the chosen file's kind on every edge.
    data: { geometry: archCurve.value }, inputs: [],
    outputs: [{ id: 'geometry', label: 'Geometry', type: geometryPortType('any', 'output'), badge: geometryBadge('any') }],
    inspectorFields: [{ path: 'geometry', label: 'Geometry', kind: 'select', inlinePort: { direction: 'output', id: 'geometry' }, required: true, defaultValue: archCurve.value,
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
        ...(['number', 'boolean'].includes(kind) ? { inlinePort: { direction: 'output' as const, id: 'value' } } : {}),
        ...(value.type === 'INT' ? { integer: true } : {}) }],
    });
  }
  return { library, blenderVersion: listing.blenderVersion, templates, groups, unsupported, finishes };
}

const portSignature = (port: WorkflowPort) => JSON.stringify([port.label, port.badge, port.type]);

/**
 * Compare a saved graph with the current library. `errors` are changes that stop the graph from running: a group
 * removed from the library or now unsupported, an input or output added, removed or retyped, or a setting without a
 * socket. `notices` record a group whose own digest, or a library whose version, differs while the interface is the same.
 * A graph saved before Studio kept the group's digest is compared by the whole library's. Every
 * message names the node and keeps the saved value in view; nothing is changed or dropped.
 */
export function reviewGeometryDocument(document: WorkflowDocument, catalog: CatalogView): { errors: string[]; notices: string[] } {
  const errors: string[] = [], notices: string[] = [];
  const templates = new Map(catalog.templates.map(template => [template.kind, template]));
  const unsupported = new Map(catalog.unsupported.map(entry => [entry.kind, entry]));
  const { library } = catalog;
  for (const node of document?.nodes ?? []) {
    if (typeof node?.kind !== 'string' || !node.kind.startsWith(groupKindPrefix)) continue;
    const name = `${node.label ?? node.kind} (${node.id})`;
    const saved = isObject(node.data) ? node.data : {};
    const values = Object.entries(saved).filter(([key]) => key !== libraryKey);
    const kept = values.length ? ` Its saved settings are kept in the file: ${values.map(([key, value]) => `${key} = ${show(value)}`).join(', ')}.` : '';
    const refused = unsupported.get(node.kind);
    if (refused) {
      errors.push(`${name}: the library group can no longer run in Studio: ${refused.diagnostics.join('; ')}.${kept}`);
      continue;
    }
    const template = templates.get(node.kind);
    if (!template) {
      errors.push(`${name}: the Geometry Nodes library no longer has this group.${kept}`);
      continue;
    }
    const changes: string[] = [];
    const reported = new Set<string>();
    for (const side of sides) {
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
    const was = libraryRecord(saved);
    if (!was) {
      notices.push(`${name}: saved without a library record; it runs against ${library.id} v${library.version} (${library.sha256.slice(0, 12)}).`);
      continue;
    }
    const now: LibraryRecord = libraryRecord(template.data) ?? library;
    const [before, after] = was.digest && now.digest ? [was.digest, now.digest] : [was.sha256, now.sha256];
    if (before !== after || was.version !== now.version || was.id !== now.id) {
      notices.push(`${name}: saved against ${was.id} v${was.version} (${String(before).slice(0, 12)}); the library is now ${now.id} v${now.version} (${after.slice(0, 12)}).` +
        (changes.length ? '' : ' The group\'s interface is unchanged, but its geometry may differ.'));
    }
  }
  return { errors, notices };
}

/** The library record in a node's data. Every field of a saved one is unchecked, so it is only compared and shown. */
const libraryRecord = (data: Data) => isObject(data[libraryKey]) ? data[libraryKey] as LibraryRecord : undefined;
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The saved graph of a list: `{ id, name, exportedAt, nodes: [{ id, group, label?, x, y, settings? }], connections:
 * [["node.output", "node.input"]] }`. Every node is its library group as the palette adds it today, with the list's
 * settings on top of the group's defaults. A group, setting, node or port the library or the list does not have is an
 * error that names it, and so is a connection the geometry kinds refuse.
 */
export function graphFromList(list: PartList, catalog: CatalogView): WorkflowFile & { documentId: string; documentName: string } {
  const nodes = list.nodes.map(({ id, group, label, x, y, settings = {} }) => {
    const template = catalog.templates.find(item => item.kind === groupKind(group));
    if (!template) throw new Error(`${id}: the Geometry Nodes library has no group ${group} that Studio can run`);
    const known = Object.keys(template.data).filter(key => key !== libraryKey);
    for (const key of Object.keys(settings)) if (!known.includes(key)) throw new Error(`${id}: ${group} has no setting ${key}; it has ${known.join(', ')}`);
    return { id, kind: template.kind, label: label ?? template.label, x, y, inputs: structuredClone(template.inputs), outputs: structuredClone(template.outputs),
      data: { ...structuredClone(template.data), ...settings } };
  });
  if (new Set(nodes.map(node => node.id)).size !== nodes.length) throw new Error('The list names two nodes alike');
  const port = (end: string, side: Side): [string, string] => {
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
 * Place, id and label stay unless `to.id` or `to.label` say otherwise, and no other node moves: makeRoom (place.ts) clears
 * the nodes a taller node would cover. A connection stays on the port with the same ID, or moves to the one `to.ports` names for
 * it; one that would be lost, or that the kinds refuse, is an error, and so is a setting the group has no input for.
 * This is how a saved graph changes over from an external tool's node to our own (asset-tooling docs/oracle-parity.md).
 */
export type Replacement = { settings?: Data; keep?: boolean | undefined; id?: string | undefined; label?: string | undefined; ports?: Record<string, string> };
export function replaceGeometryNode(document: WorkflowDocument, catalog: CatalogView, id: string, kind: string, to: Replacement = {}): WorkflowDocument {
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
  const made: WorkflowNode = { ...old, id: newId, kind, label: to.label ?? (old.label === catalog.templates.find(item => item.kind === old.kind)?.label ? template.label : old.label),
    data: { ...structuredClone(template.data), ...structuredClone(kept), ...to.settings }, inputs: structuredClone(template.inputs), outputs: structuredClone(template.outputs) };
  const ends = [['sourceNodeId', 'sourcePortId', 'outputs'], ['targetNodeId', 'targetPortId', 'inputs']] as const;
  const edges = (document.edges ?? []).map((edge): WorkflowEdge => {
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
  const replaced = { ...document, nodes: document.nodes.map(item => item === old ? made : item), edges };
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
export function upgradeGeometryDocument(document: WorkflowDocument, catalog: CatalogView): { document: WorkflowDocument; notices: string[] } {
  const templates = new Map(catalog.templates.map(template => [template.kind, template]));
  const notices: string[] = [];
  let changed = false;
  const nodes = (document?.nodes ?? []).map(node => {
    const template = templates.get(node?.kind ?? '');
    if (!template) return node;
    const typed: string[] = [];
    const upgrade = (side: Side) => (node[side] ?? []).map((port): WorkflowPort => {
      const now = template[side].find(item => item.id === port?.id);
      if (!now || !isGeometryPort(now) || now.label !== port.label || port.badge !== 'geometry' || !sameJson(port.type, untypedGeometryType)) return port;
      typed.push(`${side === 'inputs' ? 'input' : 'output'} '${port.label}' is ${(now.badge ?? '').replace('geometry · ', '')}`);
      return { ...port, type: now.type, ...(now.badge === undefined ? {} : { badge: now.badge }) };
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
export function geometryConnectionErrors(document: WorkflowDocument, catalog: Pick<GeometryCatalog, 'groups'>, accepts: Accepts = geometryKindAccepts): string[] {
  const nodes = new Map((document?.nodes ?? []).map(node => [node.id, node]));
  const groups = new Map(catalog.groups.map(group => [group.kind, group]));
  const socketKind = (node: WorkflowNode | undefined, side: Side, portId: string) => {
    const sockets = groups.get(node?.kind ?? '')?.[side];
    const socket = sockets?.find(item => isFileSocket(item) && socketKey(item.name) === portId);
    return socket ? socketGeometryKind(socket) : undefined;
  };
  const errors: string[] = [];
  for (const edge of document?.edges ?? []) {
    const source = nodes.get(edge.sourceNodeId), target = nodes.get(edge.targetNodeId);
    const input = socketKind(target, 'inputs', edge.targetPortId);
    if (!input || !source || !target) continue;
    const starter = source.kind === starterKind ? starterEntry(source.data?.geometry) : undefined;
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
export const catalogNotices = (catalog: Pick<GeometryCatalog, 'unsupported'>) => catalog.unsupported.map(entry =>
  `Not in the palette: the library group '${entry.name}' cannot run in Studio: ${entry.diagnostics.join('; ')}.`);

/**
 * The runGeometryNodeGroup request of one group node: every value input from a connected value node or the node's own
 * setting (in the group's socket order), and every geometry and material input from the connected node's output files
 * (`null` when unconnected, which the producer treats as empty geometry and refuses for a material).
 */
export function groupRequest(group: Pick<Group, 'name' | 'inputs'>, node: WorkflowNode, inputs: Data = {}, blenderVersion?: string): GeometryRequest {
  const data = isObject(node.data) ? node.data : {};
  const values: Data = {}, geometry: GeometryRequest['geometry'] = {};
  for (const socket of group.inputs) {
    const key = socketKey(socket.name);
    if (isFileSocket(socket)) {
      const given = inputs[key], kind = socket.type === 'MATERIAL' ? 'material' : 'geometry';
      if (given === undefined || given === null) { geometry[socket.name] = null; continue; }
      if (!isObject(given) || given.kind !== kind || typeof given.glb !== 'string') {
        throw new Error(`${node.label ?? node.id}: input '${socket.name}' expects ${kind === 'material' ? 'a material' : 'geometry'}`);
      }
      geometry[socket.name] = { glb: given.glb, ...(typeof given.sidecar === 'string' && given.sidecar ? { sidecar: given.sidecar } : {}) };
    } else if (Object.hasOwn(inputs, key)) {
      values[socket.name] = inputs[key];
    } else if (Object.hasOwn(data, key)) {
      values[socket.name] = data[key];
    }
  }
  return { schemaVersion: 1, group: group.name, values, geometry, ...(blenderVersion ? { blenderVersion } : {}) };
}

/** The catalog as the browser editor's module source (see src/author.ts `catalogSource`). */
export function geometryCatalogSource(catalog: GeometryCatalog, catalogModule: string): string {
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
