// Templates from library interfaces, port typing, drift review and request building (no Blender, no producer, no
// pinned producers). listing-fixture.json is Asset Tooling's real listGeometryNodeGroups() output for the native library
// including the street groups, with a geometry kind on every socket, on Blender 5.3.0;
// test/geometry.integration.ts checks the live one. fixtures/untyped.workflow.json is the starter workflow as Studio
// saved it before geometry ports had kinds.
import { expect, test } from 'bun:test';
import {
  catalogNotices, createGeometryCatalog, geometryBadge, geometryCatalogSource, geometryConnectionErrors, geometryKindAccepts, geometryKinds,
  geometryPortType, graphFromList, groupKind, groupRequest, isGeometryPort, libraryKey, outputStem, replaceGeometryNode, reviewGeometryDocument, socketKey, starterKind,
  untypedGeometryType, upgradeGeometryDocument,
} from './catalog.ts';
import type { GeometryKind, Listing, Socket } from './contract.ts';
import type { PartList } from './family-document.ts';
import type { WorkflowDocument } from '../../src/project.ts';
import type { SavedFile, SavedGraph, SavedNode } from '../../test/graph.ts';

const listing = await Bun.file(new URL('./listing-fixture.json', import.meta.url)).json();
const saved: SavedFile = await Bun.file(new URL('./workflow.json', import.meta.url)).json();
const untyped: SavedFile = await Bun.file(new URL('./fixtures/untyped.workflow.json', import.meta.url)).json();
const catalog = createGeometryCatalog(listing);
const template = (kind: string) => catalog.templates.find(item => item.kind === kind)!;
const curveToMesh = groupKind('Curve to Mesh');
const changed = (edit: (copy: Listing) => unknown) => { const copy = structuredClone(listing); edit(copy); return createGeometryCatalog(copy); };
const group = (copy: Listing, name: string) => copy.groups.find(item => item.name === name)!;
const groupNames = ['Scatter on Surface', 'Curve to Mesh', 'Boolean Cut', 'Spiral', 'Points to Curve', 'Instance on Points', 'Street Path', 'Street Sweep'];

test('every supported library group becomes a palette template with typed ports and inspector fields', () => {
  expect(catalog.library).toEqual({ id: 'asset-tooling.geometry-nodes', version: 1, sha256: listing.library.sha256 });
  expect(catalog.groups.map(item => item.name)).toEqual(groupNames);
  expect(catalog.unsupported).toEqual([]);
  expect(catalog.templates.map(item => item.kind)).toEqual([
    'geometry-nodes.group.scatter-on-surface', 'geometry-nodes.group.curve-to-mesh', 'geometry-nodes.group.boolean-cut',
    'geometry-nodes.group.spiral', 'geometry-nodes.group.points-to-curve', 'geometry-nodes.group.instance-on-points',
    'geometry-nodes.group.street-path', 'geometry-nodes.group.street-sweep', starterKind,
    'geometry.value.float', 'geometry.value.int', 'geometry.value.boolean', 'geometry.value.vector', 'geometry.value.rgba', 'geometry.value.string',
  ]);
  const tube = template(curveToMesh);
  expect(tube.label).toBe('Curve to Mesh');
  expect(tube.description).toMatch(/Sweep a round profile/);
  // Every input is a port: geometry and values alike. A value port's ID is its setting's path.
  expect(tube.inputs.map(port => [port.id, port.label, port.badge, port.type.kind])).toEqual([
    ['curve', 'Curve', 'geometry · curve', 'object'], ['radius', 'Radius', 'float', 'number'],
    ['resolution', 'Resolution', 'integer', 'number'], ['fill_caps', 'Fill Caps', 'boolean', 'boolean'],
  ]);
  expect(tube.inputs.every(port => port.optional === true)).toBe(true);
  expect(tube.outputs).toEqual([{ id: 'mesh', label: 'Mesh', type: geometryPortType('mesh', 'output'), badge: 'geometry · mesh', description: 'The swept tube mesh.' }]);
  expect(tube.inspectorFields.map(field => [field.path, field.kind, field.defaultValue, field.min, field.max])).toEqual([
    ['radius', 'number', 0.1, 0.001, 100], ['resolution', 'number', 8, 3, 256], ['fill_caps', 'boolean', false, undefined, undefined],
  ]);
  expect(tube.inspectorFields[0]!.description).toContain('Tube radius in metres.');
  expect(tube.data).toEqual({ [libraryKey]: { ...catalog.library, digest: group(listing, 'Curve to Mesh').digest }, radius: 0.1, resolution: 8, fill_caps: false });
  const scatter = template(groupKind('Scatter on Surface'));
  expect(scatter.inputs.filter(isGeometryPort).map(port => port.id)).toEqual(['surface', 'instance']);
  expect(scatter.outputs.map(port => port.id)).toEqual(['points', 'instances']);
  expect(scatter.inspectorFields.map(field => field.path)).toEqual(['density', 'seed', 'instance_scale', 'align_to_normal']);
  // Booleans and Mesh in and out of Boolean Cut: an input and an output may share a name.
  expect(template(groupKind('Boolean Cut')).inputs.map(port => port.id)).toEqual(['mesh', 'cutter', 'hole_tolerant']);
  expect(template(groupKind('Boolean Cut')).outputs.map(port => port.id)).toEqual(['mesh']);
});

test('port types connect geometry to geometry and values to values only', () => {
  const ports = catalog.templates.flatMap(item => [...item.inputs, ...item.outputs]);
  const geometry = ports.filter(isGeometryPort);
  expect(geometry.length).toBeGreaterThan(0);
  expect(geometry.every(port => port.badge!.startsWith('geometry · '))).toBe(true);
  expect(ports.filter(port => !isGeometryPort(port)).every(port => port.type.kind !== 'object' && !port.badge!.startsWith('geometry'))).toBe(true);
  expect(template('geometry.value.float').outputs[0]!.type).toEqual({ kind: 'number' });
  expect(template('geometry.value.vector').outputs[0]!.type).toEqual({ kind: 'array', element: { kind: 'number' } });
  expect(template(starterKind).outputs[0]).toMatchObject({ type: geometryPortType('any', 'output'), badge: 'geometry · any' });
  expect(template(starterKind).inspectorFields[0]!.options!.map(option => option.value)).toEqual(['arch-curve', 'cutter-block']);
});

test('geometry ports are typed by the kind each socket declares, and the badge shows it', () => {
  // The reviewed kinds of asset-tooling#1109's GEOMETRY_KINDS, as the listing reports them.
  const kinds = Object.fromEntries(catalog.templates.filter(item => item.kind.startsWith('geometry-nodes.group.')).map(item => [item.label,
    [...item.inputs.filter(isGeometryPort).map(port => `${port.label} ← ${port.badge}`), ...item.outputs.map(port => `${port.label} → ${port.badge}`)]]));
  expect(kinds).toEqual({
    'Scatter on Surface': ['Surface ← geometry · mesh', 'Instance ← geometry · mesh', 'Points → geometry · points', 'Instances → geometry · instances'],
    'Curve to Mesh': ['Curve ← geometry · curve', 'Mesh → geometry · mesh'],
    'Boolean Cut': ['Mesh ← geometry · mesh', 'Cutter ← geometry · mesh', 'Mesh → geometry · mesh'],
    Spiral: ['Curve → geometry · curve'],
    'Street Path': ['Curve → geometry · curve'],
    'Street Sweep': ['Curve ← geometry · curve', 'Mesh → geometry · mesh'],
    'Points to Curve': ['Points ← geometry · points', 'Curve → geometry · curve'],
    'Instance on Points': ['Points ← geometry · points', 'Instance ← geometry · mesh', 'Instances → geometry · instances', 'Mesh → geometry · mesh'],
  });
  // An output carries its kind; an input admits exactly the output kinds the producer's rule accepts.
  expect(geometryPortType('curve', 'output').properties!.geometryKind!.type).toEqual({ kind: 'literal', value: 'curve' });
  expect(geometryPortType('any', 'output').properties!.geometryKind!.type).toEqual({ kind: 'any' });
  expect(geometryPortType('mesh', 'input').properties!.geometryKind!.type).toEqual({ kind: 'union', types: [
    { kind: 'literal', value: 'mesh' }, { kind: 'literal', value: 'instances' }] });
  expect(geometryPortType('points', 'input').properties!.geometryKind!.type).toEqual({ kind: 'union', types: [{ kind: 'literal', value: 'points' }] });
  expect(geometryPortType('any', 'input').properties!.geometryKind!.type).toEqual({ kind: 'unknown' });
  // A material's tag is not geometry's, so it fits a material port and no geometry port, `any` included.
  expect(geometryPortType('material', 'input')).toEqual({ kind: 'object', properties: { kind: { type: { kind: 'literal', value: 'material' } } } });
  expect(geometryPortType('material', 'output')).toEqual(geometryPortType('material', 'input'));
  const tag = (kind: GeometryKind) => (geometryPortType(kind, 'output').properties!.kind!.type as { value: unknown }).value;
  const admitted = (input: GeometryKind, output: GeometryKind) => {
    if (tag(input) !== tag(output)) return false;
    if (input === 'material') return true;
    const type = geometryPortType(input, 'input').properties!.geometryKind!.type as { kind: string; types: { value: unknown }[] };
    return type.kind === 'unknown' || output === 'any' || type.types.some(item => item.value === output);
  };
  for (const input of geometryKinds) for (const output of geometryKinds) expect([input, output, admitted(input, output)]).toEqual([input, output, geometryKindAccepts(input, output)]);
  // The rule itself: equal kinds, `any` on either side for geometry, instances into a mesh input; nothing else.
  expect(geometryKinds.flatMap(input => geometryKinds.filter(output => geometryKindAccepts(input, output)).map(output => `${output}→${input}`))).toEqual([
    'mesh→mesh', 'instances→mesh', 'any→mesh', 'curve→curve', 'any→curve', 'points→points', 'any→points', 'instances→instances', 'any→instances',
    'mesh→any', 'curve→any', 'points→any', 'instances→any', 'any→any',
    'material→material',
  ]);
  expect([geometryBadge('points'), geometryBadge('material')]).toEqual(['geometry · points', 'shader · material']);
});

test('a socket without a kind (a listing from before kinds) is any; an unknown kind keeps the group out of the palette', () => {
  const older = changed(copy => { for (const item of copy.groups) for (const socket of [...item.inputs, ...item.outputs]) delete socket.geometryKind; });
  const tube = older.templates.find(item => item.kind === curveToMesh)!;
  expect(tube.inputs[0]).toMatchObject({ badge: 'geometry · any', type: geometryPortType('any', 'input') });
  expect(tube.outputs[0]).toMatchObject({ badge: 'geometry · any', type: geometryPortType('any', 'output') });
  const odd = changed(copy => { (group(copy, 'Spiral').outputs[0] as { geometryKind?: string | null }).geometryKind = 'volume'; });
  expect(odd.unsupported).toEqual([{ name: 'Spiral', kind: 'geometry-nodes.group.spiral', diagnostics: ['output socket \'Curve\' has unknown geometry kind "volume"'] }]);
});

test('connections are checked by kind, starter geometry by the kind of the file it chose', () => {
  expect(geometryConnectionErrors(saved.document, catalog)).toEqual([]);
  const wire = (document: SavedGraph, from: string, fromPort: string, to: string, toPort: string) => {
    const copy = structuredClone(document);
    copy.edges = copy.edges.filter(edge => !(edge.targetNodeId === to && edge.targetPortId === toPort));
    copy.edges.push({ id: 'wrong', sourceNodeId: from, sourcePortId: fromPort, targetNodeId: to, targetPortId: toPort });
    return copy;
  };
  expect(geometryConnectionErrors(wire(saved.document, 'cut', 'mesh', 'tube', 'curve'), catalog)).toEqual([
    'Incompatible geometry connection: Boolean Cut (cut) → Mesh (geometry · mesh) cannot feed Curve to Mesh (tube) → Curve (geometry · curve), which takes curve geometry.',
  ]);
  expect(geometryConnectionErrors(wire(saved.document, 'scatter', 'points', 'cut', 'cutter'), catalog)).toEqual([
    'Incompatible geometry connection: Scatter on Surface (scatter) → Points (geometry · points) cannot feed Boolean Cut (cut) → Cutter (geometry · mesh), which takes mesh geometry.',
  ]);
  // The starter's port is `any`; the cutter block it chose is a mesh.
  expect(geometryConnectionErrors(wire(saved.document, 'cutter', 'geometry', 'tube', 'curve'), catalog)).toEqual([
    'Incompatible geometry connection: Cutter block (cutter) → Geometry (Cutter block (mesh, 2.3 × 1.6 × 2 m): mesh) cannot feed Curve to Mesh (tube) → Curve (geometry · curve), which takes curve geometry.',
  ]);
  // Instances into a mesh input are accepted; the rule can be the producer's own.
  expect(geometryConnectionErrors(wire(saved.document, 'blocks', 'instances', 'cut', 'cutter'), catalog)).toEqual([]);
  const calls: string[] = [];
  geometryConnectionErrors(saved.document, catalog, (input, output) => { calls.push(`${output}→${input}`); return true; });
  expect(calls).toEqual(['curve→curve', 'mesh→mesh', 'mesh→mesh', 'mesh→mesh', 'points→points', 'mesh→mesh']);
});

test('a graph saved before geometry ports had kinds is typed from the library with a notice, not reported as changed', () => {
  expect(untyped.document.nodes.flatMap(node => [...node.inputs, ...node.outputs]).filter(isGeometryPort)
    .every(port => port.badge === 'geometry' && JSON.stringify(port.type) === JSON.stringify(untypedGeometryType))).toBe(true);
  // Before the upgrade, every typed port is an interface change.
  expect(reviewGeometryDocument(untyped.document, catalog).errors).toHaveLength(3);
  const before = JSON.stringify(untyped);
  const { document, notices } = upgradeGeometryDocument(untyped.document, catalog);
  expect(JSON.stringify(untyped)).toBe(before);
  expect(notices).toEqual([
    "Arch curve (arch): saved before geometry ports had kinds; its geometry ports now take the library's kinds: output 'Geometry' is any. Save the graph to keep them.",
    "Curve to Mesh (tube): saved before geometry ports had kinds; its geometry ports now take the library's kinds: input 'Curve' is curve, output 'Mesh' is mesh. Save the graph to keep them.",
    "Cutter block (cutter): saved before geometry ports had kinds; its geometry ports now take the library's kinds: output 'Geometry' is any. Save the graph to keep them.",
    "Boolean Cut (cut): saved before geometry ports had kinds; its geometry ports now take the library's kinds: input 'Mesh' is mesh, input 'Cutter' is mesh, output 'Mesh' is mesh. Save the graph to keep them.",
    "Scatter on Surface (scatter): saved before geometry ports had kinds; its geometry ports now take the library's kinds: input 'Surface' is mesh, input 'Instance' is mesh, output 'Points' is points, output 'Instances' is instances. Save the graph to keep them.",
  ]);
  for (const node of document.nodes) {
    const now = structuredClone(template(node.kind!));
    // Typing geometry ports must preserve the older graph's value-port help.
    if (node.id === 'scatter') {
      const seed = now.inputs.find(port => port.id === 'seed')!;
      expect(seed.description).toBe('The seed: another seed places the points elsewhere.');
      seed.description = 'Random seed: another seed places the points elsewhere.';
    }
    expect([node.id, node.inputs, node.outputs]).toEqual([node.id, now.inputs, now.outputs]);
  }
  // No interface change is reported; the graph was saved against an older library digest, which is a notice.
  const review = reviewGeometryDocument(document, catalog);
  expect(review.errors).toEqual([]);
  expect(review.notices).toHaveLength(3);
  expect(review.notices[0]).toMatch(/^Curve to Mesh \(tube\): saved against asset-tooling\.geometry-nodes v1 \(a3895ff03c4c\); .* The group's interface is unchanged/);
  expect(geometryConnectionErrors(document, catalog)).toEqual([]);
  // A typed graph is returned as it is.
  expect(upgradeGeometryDocument(saved.document, catalog)).toEqual({ document: saved.document, notices: [] });
  expect(upgradeGeometryDocument(saved.document, catalog).document).toBe(saved.document);
  // An untyped port whose socket was retyped to a value, or removed, is left for the review to report.
  const retyped = changed(copy => { const tube = group(copy, 'Curve to Mesh'); tube.inputs[0] = { ...tube.inputs[0]!, type: 'FLOAT', geometryKind: null, default: 0 }; });
  const kept = upgradeGeometryDocument(untyped.document, retyped).document;
  expect(kept.nodes.find(node => node.id === 'tube')!.inputs![0]!.badge).toBe('geometry');
  expect(reviewGeometryDocument(kept, retyped).errors[0]).toContain("input 'Curve' changed from geometry to float");
});

test('socket keys and output stems', () => {
  expect(socketKey('Instance Scale')).toBe('instance_scale');
  expect(socketKey('2D Size')).toBe('s_2d_size');
  expect(socketKey('!!!')).toBe('socket');
  expect(outputStem('Instance Scale')).toBe('instance-scale');
  expect(groupKind('Scatter on Surface')).toBe('geometry-nodes.group.scatter-on-surface');
});

test('a group with an unsupported socket stays out of the palette and is reported with its diagnostics', () => {
  const copy = structuredClone(listing);
  copy.groups.push({
    name: 'Paint', description: 'Take an object.', supported: false, diagnostics: ["Paint: input socket 'Finish' has unsupported type OBJECT"],
    inputs: [{ name: 'Geometry', type: 'GEOMETRY', supported: true }, { name: 'Finish', type: 'OBJECT', supported: false }],
    outputs: [{ name: 'Geometry', type: 'GEOMETRY', supported: true }],
  }, {
    name: 'Measure', description: 'A value output.', supported: true, diagnostics: [],
    inputs: [{ name: 'Mesh', type: 'GEOMETRY', supported: true }], outputs: [{ name: 'Area', type: 'FLOAT', supported: true }],
  }, {
    name: 'Clash', description: 'Two sockets with one key.', supported: true, diagnostics: [],
    inputs: [{ name: 'A b', type: 'FLOAT', default: 0, supported: true }, { name: 'A-b', type: 'FLOAT', default: 0, supported: true }],
    outputs: [{ name: 'Geometry', type: 'GEOMETRY', supported: true }],
  });
  const wider = createGeometryCatalog(copy);
  expect(wider.groups.map(item => item.name)).toEqual(groupNames);
  expect(wider.unsupported).toEqual([
    { name: 'Paint', kind: 'geometry-nodes.group.paint', diagnostics: ["Paint: input socket 'Finish' has unsupported type OBJECT", "input socket 'Finish' has unsupported type OBJECT"] },
    { name: 'Measure', kind: 'geometry-nodes.group.measure', diagnostics: ["output socket 'Area' is FLOAT, not geometry or a material"] },
    { name: 'Clash', kind: 'geometry-nodes.group.clash', diagnostics: ["input sockets 'A b' and 'A-b' both become the port a_b"] },
  ]);
  expect(catalogNotices(wider)[0]).toBe("Not in the palette: the library group 'Paint' cannot run in Studio: Paint: input socket 'Finish' has unsupported type OBJECT; input socket 'Finish' has unsupported type OBJECT.");
  // A saved graph that uses a group which became unsupported is refused with the diagnostic and its values.
  const document = { nodes: [{ id: 'paint', kind: 'geometry-nodes.group.paint', label: 'Paint', data: { [libraryKey]: wider.library, gloss: 0.4 } }], edges: [] } as unknown as WorkflowDocument;
  expect(reviewGeometryDocument(document, wider).errors).toEqual([
    "Paint (paint): the library group can no longer run in Studio: Paint: input socket 'Finish' has unsupported type OBJECT; input socket 'Finish' has unsupported type OBJECT. Its saved settings are kept in the file: gloss = 0.4.",
  ]);
  expect(() => createGeometryCatalog({ ...listing, schema: 'other' })).toThrow(/geometry-nodes-library-v1/);
  expect(() => createGeometryCatalog({ ...listing, library: { id: 'x', version: 1, sha256: 'short' } })).toThrow(/identity/);
});

test('the committed starter workflow matches the library interfaces it was saved against, with no curve fixture', () => {
  expect(reviewGeometryDocument(saved.document, catalog)).toEqual({ errors: [], notices: [] });
  const kinds = saved.document.nodes.map(node => node.kind);
  expect(kinds).toEqual([groupKind('Spiral'), curveToMesh, starterKind, groupKind('Boolean Cut'), groupKind('Scatter on Surface'), groupKind('Instance on Points')]);
  // The only starter geometry is the cutter block, a mesh; the curve comes from Spiral.
  expect(saved.document.nodes.filter(node => node.kind === starterKind).map(node => node.data)).toEqual([{ geometry: 'cutter-block' }]);
  expect(saved.document.edges.map(edge => `${edge.sourceNodeId}.${edge.sourcePortId}>${edge.targetNodeId}.${edge.targetPortId}`)).toEqual([
    'spiral.curve>tube.curve', 'tube.mesh>cut.mesh', 'cutter.geometry>cut.cutter', 'cut.mesh>scatter.surface',
    'scatter.points>blocks.points', 'cutter.geometry>blocks.instance',
  ]);
});

test('drift: an added, removed or retyped socket, a removed group and a changed library digest are reported, values kept', () => {
  const drifted = changed(copy => {
    const tube = group(copy, 'Curve to Mesh');
    tube.inputs.push({ name: 'Twist', identifier: 'Socket_9', type: 'FLOAT', description: 'Twist.', default: 0, min: null, max: null, subtype: null, supported: true } as Socket);
    const cut = group(copy, 'Boolean Cut');
    cut.inputs = cut.inputs.filter(socket => socket.name !== 'Hole Tolerant');
    group(copy, 'Scatter on Surface').inputs.find(socket => socket.name === 'Seed')!.type = 'FLOAT';
    copy.library.sha256 = 'b'.repeat(64);
    for (const item of copy.groups) item.digest = 'b'.repeat(64);
  });
  const { errors, notices } = reviewGeometryDocument(saved.document, drifted);
  expect(errors).toEqual([
    "Curve to Mesh (tube): the library group's interface changed since this graph was saved: input 'Twist' (float, default 0) was added. Replace the node from the palette and re-enter the values you want to keep.",
    "Boolean Cut (cut): the library group's interface changed since this graph was saved: input 'Hole Tolerant' (boolean) was removed (saved value false kept in the file). Replace the node from the palette and re-enter the values you want to keep.",
    "Scatter on Surface (scatter): the library group's interface changed since this graph was saved: input 'Seed' changed from integer to float (saved value 3 kept in the file). Replace the node from the palette and re-enter the values you want to keep.",
  ]);
  expect(notices).toHaveLength(5);
  expect(notices[1]).toBe(`Curve to Mesh (tube): saved against asset-tooling.geometry-nodes v1 (${group(listing, 'Curve to Mesh').digest!.slice(0, 12)}); the library is now asset-tooling.geometry-nodes v1 (bbbbbbbbbbbb).`);

  // Another group joined the library: its digest changed, but none of this graph's groups did.
  const grown = changed(copy => { copy.library.sha256 = 'c'.repeat(64); });
  expect(reviewGeometryDocument(saved.document, grown)).toEqual({ errors: [], notices: [] });
  // One group changed inside: the graph still runs, with a notice for its node only.
  const digest = reviewGeometryDocument(saved.document, changed(copy => { group(copy, 'Scatter on Surface').digest = 'd'.repeat(64); }));
  expect(digest.errors).toEqual([]);
  expect(digest.notices).toEqual([expect.stringMatching(/^Scatter on Surface \(scatter\): saved against .* \(dddddddddddd\)\. The group's interface is unchanged, but its geometry may differ\.$/)]);
  // A graph saved without its groups' digests can only be compared by the whole library's.
  const older = structuredClone(saved.document);
  for (const node of older.nodes) if (node.data[libraryKey]) delete node.data[libraryKey].digest;
  expect(reviewGeometryDocument(older, grown).notices).toHaveLength(5);
  const version = reviewGeometryDocument(saved.document, changed(copy => { copy.library.version = 2; }));
  expect(version.errors).toEqual([]);
  expect(version.notices[0]).toMatch(/v1 .* is now asset-tooling.geometry-nodes v2/);

  // A group removed from the library, and a renamed output.
  const removed = reviewGeometryDocument(saved.document, changed(copy => { copy.groups = copy.groups.filter(item => item.name !== 'Curve to Mesh'); }));
  expect(removed.errors).toEqual(['Curve to Mesh (tube): the Geometry Nodes library no longer has this group. Its saved settings are kept in the file: radius = 0.25, resolution = 16, fill_caps = true.']);
  const renamed = reviewGeometryDocument(saved.document, changed(copy => { group(copy, 'Boolean Cut').outputs[0]!.name = 'Result'; }));
  expect(renamed.errors[0]).toContain("output 'Mesh' (geometry · mesh) was removed; output 'Result' (geometry · mesh) was added");
  // A socket whose declared kind changes is an interface change.
  const rekinded = reviewGeometryDocument(saved.document, changed(copy => { group(copy, 'Curve to Mesh').inputs[0]!.geometryKind = 'any'; }));
  expect(rekinded.errors).toEqual([expect.stringContaining("Curve to Mesh (tube): the library group's interface changed since this graph was saved: input 'Curve' changed from geometry · curve to geometry · any")]);

  // A setting without a socket is reported, not dropped.
  const extra = structuredClone(saved.document);
  extra.nodes.find(node => node.id === 'tube')!.data.taper = 0.5;
  expect(reviewGeometryDocument(extra, catalog).errors).toEqual([expect.stringContaining('the setting taper = 0.5 has no input socket')]);
  // The review never changes the document.
  expect(extra.nodes.find(node => node.id === 'tube')!.data.taper).toBe(0.5);
});

test('builds the producer request from settings, connected values and connected geometry', () => {
  const scatter = catalog.groups.find(item => item.name === 'Scatter on Surface')!;
  const node = saved.document.nodes.find(item => item.id === 'scatter')!;
  expect(groupRequest(scatter, node, { surface: { kind: 'geometry', glb: 'outputs/cut.glb', sidecar: 'outputs/cut.geometry.json' } }, '5.3.0')).toEqual({
    schemaVersion: 1, group: 'Scatter on Surface', blenderVersion: '5.3.0',
    values: { Density: 10, Seed: 3, 'Instance Scale': 1, 'Align to Normal': true },
    geometry: { Surface: { glb: 'outputs/cut.glb', sidecar: 'outputs/cut.geometry.json' }, Instance: null },
  });
  // A connected value replaces the node's own setting; a starter mesh without a sidecar sends only its GLB.
  expect(groupRequest(scatter, node, { seed: 12, instance: { kind: 'geometry', glb: 'outputs/block.glb', sidecar: null } })).toEqual({
    schemaVersion: 1, group: 'Scatter on Surface',
    values: { Density: 10, Seed: 12, 'Instance Scale': 1, 'Align to Normal': true },
    geometry: { Surface: null, Instance: { glb: 'outputs/block.glb' } },
  });
  // A setting missing from an older node is left to the producer's default.
  expect(groupRequest(scatter, { ...node, data: { density: 5 } }).values).toEqual({ Density: 5 });
  expect(() => groupRequest(scatter, node, { surface: 4 })).toThrow("Scatter on Surface: input 'Surface' expects geometry");
});

test('the editor catalog source carries the templates and the review', async () => {
  const source = geometryCatalogSource(catalog, new URL('./catalog.ts', import.meta.url).pathname);
  const path = new URL('./.catalog-source.test-generated.ts', import.meta.url).pathname;
  await Bun.write(path, source);
  try {
    const module = await import(path);
    expect(module.nodeTemplates).toEqual(catalog.templates);
    expect(module.knownKind('geometry-nodes.group.gone')).toBe(true);
    expect(module.knownKind('settlement.showcase')).toBe(false);
    expect(module.reviewDocument(saved.document)).toEqual([]);
    expect(module.upgradeDocument(saved.document)).toBe(saved.document);
    // The editor upgrades an untyped graph, then its review shows the upgrade's notices and no interface change.
    const upgraded = module.upgradeDocument(untyped.document);
    const shown: string[] = module.reviewDocument(upgraded);
    expect(shown.filter(message => message.includes('interface changed'))).toEqual([]);
    expect(shown.filter(message => message.includes('saved before geometry ports had kinds'))).toHaveLength(5);
    expect(shown.filter(message => message.includes("The group's interface is unchanged"))).toHaveLength(3);
    // The review reports a connection whose kinds do not fit.
    const wrong = structuredClone(saved.document);
    wrong.edges.find(edge => edge.id === 'spiral-tube')!.sourceNodeId = 'cutter';
    wrong.edges.find(edge => edge.id === 'spiral-tube')!.sourcePortId = 'geometry';
    expect(module.reviewDocument(wrong)).toEqual([expect.stringContaining('Incompatible geometry connection: Cutter block (cutter)')]);
  } finally { await Bun.file(path).delete(); }
});

test('nested Blender blocks are neither palette actions nor authoring errors', () => {
  const withBlock = changed(copy => copy.groups.push({
    ...copy.groups[0]!, role: 'block', name: 'Seeded Value', supported: false, diagnostics: ['internal block'],
  }));
  expect(withBlock.templates).toEqual(catalog.templates);
  expect(catalogNotices(withBlock)).toEqual([]);
});

test('the producer\'s mesh operations have their own palette section and take meshes only', async () => {
  const operations = await Bun.file(new URL('./fixtures/mesh-operations.json', import.meta.url)).json();
  const mixed = changed(copy => copy.groups.push(...operations));
  const templates = mixed.templates.filter(item => item.category === 'Mesh operations');
  expect(templates.map(item => item.label)).toEqual(['Simplify Mesh', 'Bake Maps', 'Bake Rock Surface', 'Levels of Detail', 'Check Levels', 'Collision Mesh']);
  expect(templates[1]!.inputs.filter(isGeometryPort).map(port => port.id)).toEqual(['detailed', 'mesh']);
  expect(templates[0]!.inspectorFields.find(field => field.path === 'triangles')).toMatchObject({ kind: 'number', integer: true, defaultValue: 2000, min: 16, max: 200000 });
  // The groups keep their section, and an unknown family falls back to it.
  expect(mixed.templates.find(item => item.kind === curveToMesh)!.category).toBe('Geometry Nodes library');
  expect(changed(copy => copy.groups.push({ ...operations[0], family: 'toString' })).templates.find(item => item.label === 'Simplify Mesh')!.category).toBe('Geometry Nodes library');
  const node = (id: string, name: string) => ({ id, label: name, ...structuredClone(mixed.templates.find(item => item.kind === groupKind(name)) as object) }) as SavedNode;
  const wire = (from: string, port: string) => ({ nodes: [{ ...node('a', from), id: 'a' }, { ...node('b', 'Simplify Mesh'), id: 'b' }],
    edges: [{ id: 'e', sourceNodeId: 'a', sourcePortId: port, targetNodeId: 'b', targetPortId: 'mesh' }] });
  expect(geometryConnectionErrors(wire('Curve to Mesh', 'mesh'), mixed)).toEqual([]);
  expect(geometryConnectionErrors(wire('Spiral', 'curve'), mixed)).toHaveLength(1);
});

test('material groups are in the palette, and a material reaches a mesh only through a material input', async () => {
  // fixtures/materials.json is the producer's real listing of its material groups and Set Material.
  const materials = await Bun.file(new URL('./fixtures/materials.json', import.meta.url)).json();
  const mixed = changed(copy => copy.groups.push(...materials));
  expect(mixed.unsupported).toEqual([]);
  expect(mixed.templates.filter(item => item.category === 'Materials').map(item => item.label)).toEqual(['Stone Material', 'Wood Material', 'Plaster Material', 'Set Material']);
  const of = (name: string) => mixed.templates.find(item => item.kind === groupKind(name))!;
  expect(of('Stone Material').outputs).toEqual([expect.objectContaining({ id: 'material', badge: 'shader · material', type: geometryPortType('material', 'output') })]);
  expect(of('Stone Material').inspectorFields.map(field => field.path)).toEqual(['color', 'roughness', 'size', 'cracks', 'relief', 'seed']);
  // The material is no setting, and unlike a mesh it is needed.
  expect(of('Set Material').inspectorFields).toEqual([]);
  expect(of('Set Material').inputs.map(port => [port.id, port.badge, port.optional === true])).toEqual([['mesh', 'geometry · mesh', true], ['material', 'shader · material', false]]);

  const node = (id: string, name: string) => ({ ...structuredClone(of(name) as object), id }) as SavedNode;
  const wire = (from: string, port: string, to: string, target: string) => geometryConnectionErrors({ nodes: [node('a', from), node('b', to)],
    edges: [{ id: 'e', sourceNodeId: 'a', sourcePortId: port, targetNodeId: 'b', targetPortId: target }] }, mixed);
  expect(wire('Wood Material', 'material', 'Set Material', 'material')).toEqual([]);
  expect(wire('Set Material', 'mesh', 'Boolean Cut', 'mesh')).toEqual([]);
  expect(wire('Stone Material', 'material', 'Boolean Cut', 'mesh')).toEqual([
    'Incompatible geometry connection: Stone Material (a) → Material (shader · material) cannot feed Boolean Cut (b) → Mesh (geometry · mesh), which takes mesh geometry.',
  ]);
  expect(wire('Curve to Mesh', 'mesh', 'Set Material', 'material')).toEqual([
    'Incompatible geometry connection: Curve to Mesh (a) → Mesh (geometry · mesh) cannot feed Set Material (b) → Material (shader · material), which takes a material.',
  ]);

  const set = mixed.groups.find(item => item.name === 'Set Material')!;
  const mesh = { kind: 'geometry', glb: 'outputs/mesh.glb' }, material = { kind: 'material', glb: 'outputs/stone.glb', sidecar: 'outputs/stone.geometry.json' };
  expect(groupRequest(set, node('dress', 'Set Material'), { mesh, material })).toEqual({
    schemaVersion: 1, group: 'Set Material', values: {},
    geometry: { Mesh: { glb: 'outputs/mesh.glb' }, Material: { glb: 'outputs/stone.glb', sidecar: 'outputs/stone.geometry.json' } },
  });
  expect(() => groupRequest(set, node('dress', 'Set Material'), { mesh: material })).toThrow("input 'Mesh' expects geometry");
  expect(() => groupRequest(set, node('dress', 'Set Material'), { material: mesh })).toThrow("input 'Material' expects a material");

  // The saved graph with a material keeps its ports, and another material takes the first one's place and connection.
  const { document }: SavedFile = await Bun.file(new URL('./material-cliffs.workflow.json', import.meta.url)).json();
  for (const id of ['stone', 'dressed']) {
    const saved = document.nodes.find(item => item.id === id)!, now = mixed.templates.find(item => item.kind === saved.kind)!;
    expect([saved.inputs, saved.outputs]).toEqual([now.inputs, now.outputs]);
  }
  const pair = { nodes: document.nodes.filter(item => ['stone', 'dressed'].includes(item.id)), edges: document.edges.filter(edge => edge.sourceNodeId === 'stone') };
  const wood = replaceGeometryNode(pair, mixed, 'stone', groupKind('Wood Material'), { settings: { contrast: 0.2 } });
  expect(wood.nodes[0]).toMatchObject({ id: 'stone', label: 'Wood Material', data: { contrast: 0.2 } });
  expect(wood.edges).toEqual(pair.edges);
});

test('a saved node changes over to another group as the palette adds it, with its place and connections', () => {
  const streetPath = groupKind('Street Path');
  const before = structuredClone(saved.document);
  const spiral = saved.document.nodes.find(node => node.id === 'spiral')!;
  const replaced = replaceGeometryNode(saved.document, catalog, 'spiral', streetPath, { settings: { length: 12 }, id: 'path' });
  expect(saved.document).toEqual(before);
  const path = replaced.nodes.find(node => node.id === 'path')!;
  // Today's ports and library record, the named setting over the group's defaults, and the old node's place and order.
  expect(replaced.nodes.map(node => node.id)).toEqual(saved.document.nodes.map(node => node.id === 'spiral' ? 'path' : node.id));
  expect(Object.keys(path)).toEqual(Object.keys(spiral));
  expect([path.kind, path.label, path.x, path.y]).toEqual([streetPath, 'Street Path', spiral.x, spiral.y]);
  expect(path.data).toEqual({ ...template(streetPath).data, length: 12 });
  expect([path.inputs, path.outputs]).toEqual([template(streetPath).inputs, template(streetPath).outputs]);
  // The curve still feeds the tube, now from the new node. Nothing else moved.
  expect(replaced.edges.find(edge => edge.id === 'spiral-tube')).toEqual({ id: 'spiral-tube', sourceNodeId: 'path', sourcePortId: 'curve', targetNodeId: 'tube', targetPortId: 'curve' });
  expect(replaced.edges.filter(edge => edge.id !== 'spiral-tube')).toEqual(saved.document.edges.filter(edge => edge.id !== 'spiral-tube'));
  expect(reviewGeometryDocument(replaced, catalog).errors).toEqual([]);
  expect(reviewGeometryDocument(replaced, catalog).notices.filter(notice => notice.includes('(path)'))).toEqual([]);
  expect(geometryConnectionErrors(replaced, catalog)).toEqual([]);
  // A label the author chose stays; a new one can be given.
  const named = structuredClone(saved.document);
  named.nodes.find(node => node.id === 'spiral')!.label = 'Stair rail';
  expect(replaceGeometryNode(named, catalog, 'spiral', streetPath).nodes.find(node => node.id === 'spiral')!.label).toBe('Stair rail');
  expect(replaceGeometryNode(named, catalog, 'spiral', streetPath, { label: 'Lane' }).nodes.find(node => node.id === 'spiral')!.label).toBe('Lane');

  // The same group again takes today's library record and keeps every setting: how a graph follows a library change.
  const stale = structuredClone(saved.document);
  const tube = stale.nodes.find(node => node.id === 'tube')!;
  tube.data = { ...tube.data, [libraryKey]: { ...tube.data[libraryKey], digest: 'f'.repeat(64) }, radius: 0.4 };
  expect(reviewGeometryDocument(stale, catalog).notices.some(notice => notice.includes('(tube)'))).toBe(true);
  const refreshed = replaceGeometryNode(stale, catalog, 'tube', curveToMesh, { keep: true, settings: { resolution: 8 } });
  expect(refreshed.nodes.find(node => node.id === 'tube')!.data).toEqual({ ...template(curveToMesh).data, radius: 0.4, resolution: 8, fill_caps: true });
  expect(reviewGeometryDocument(refreshed, catalog).notices.filter(notice => notice.includes('(tube)'))).toEqual([]);
  expect(refreshed.edges).toEqual(stale.edges);
  // Without `keep` the group's defaults come back; with it, a setting the new group lacks is refused, not dropped.
  expect(replaceGeometryNode(stale, catalog, 'tube', curveToMesh).nodes.find(node => node.id === 'tube')!.data!.radius).toBe(template(curveToMesh).data.radius);
  expect(() => replaceGeometryNode(saved.document, catalog, 'spiral', streetPath, { keep: true })).toThrow('Street Path has no input start_radius; it has length, bend');

  // A connection stays on the port with the same ID, or moves to the one named for it. One that would be lost is refused.
  expect(replaceGeometryNode(saved.document, catalog, 'tube', groupKind('Street Sweep')).edges.find(edge => edge.id === 'tube-cut')!.sourcePortId).toBe('mesh');
  const cut = groupKind('Boolean Cut');
  expect(() => replaceGeometryNode(saved.document, catalog, 'scatter', cut)).toThrow('Boolean Cut has no input surface for the connection cut-scatter; name one of mesh, cutter, hole_tolerant for surface');
  expect(() => replaceGeometryNode(saved.document, catalog, 'scatter', cut, { ports: { surface: 'mesh' } })).toThrow('Boolean Cut has no output points for the connection scatter-blocks');
  // Negative controls: a connection the kinds refuse, and everything that would be dropped or made up.
  expect(() => replaceGeometryNode(saved.document, catalog, 'scatter', cut, { ports: { surface: 'mesh', points: 'mesh' } }))
    .toThrow('Incompatible geometry connection: Boolean Cut (scatter) → Mesh (geometry · mesh) cannot feed Instance on Points (blocks) → Points (geometry · points)');
  expect(() => replaceGeometryNode(saved.document, catalog, 'spiral', streetPath, { settings: { turns: 2 } })).toThrow('Street Path has no input turns; it has length, bend');
  expect(() => replaceGeometryNode(saved.document, catalog, 'spiral', streetPath, { id: 'tube' })).toThrow('The graph already has a node tube');
  expect(() => replaceGeometryNode(saved.document, catalog, 'missing', streetPath)).toThrow('The graph has no node missing');
  expect(() => replaceGeometryNode(saved.document, catalog, 'spiral', groupKind('French House'))).toThrow('has no group geometry-nodes.group.french-house that Studio can run');
  expect(() => replaceGeometryNode(saved.document, catalog, 'spiral', starterKind)).toThrow('has no group geometry.starter');
});

test('a list of nodes and connections becomes the graph the palette would build', () => {
  const list: PartList = {
    id: 'rail', name: 'Rail', exportedAt: '2026-12-25T00:00:00.000Z',
    nodes: [{ id: 'spiral', group: 'Spiral', x: 10, y: 20, settings: { turns: 3 } }, { id: 'tube', group: 'Curve to Mesh', label: 'Rail', x: 300, y: 20 }],
    connections: [['spiral.curve', 'tube.curve']],
  };
  const file = graphFromList(list, catalog), spiralKind = groupKind('Spiral');
  expect(file).toMatchObject({ format: '@moritzbrantner/workflow-editor/document', version: 1, exportedAt: list.exportedAt, documentId: 'rail', documentName: 'Rail' });
  const [spiral, tube] = file.document.nodes as [SavedNode, SavedNode];
  expect(spiral).toEqual({ id: 'spiral', kind: spiralKind, label: 'Spiral', x: 10, y: 20, inputs: template(spiralKind).inputs, outputs: template(spiralKind).outputs,
    data: { ...template(spiralKind).data, turns: 3 } });
  expect(template(spiralKind).data.turns).not.toBe(3);
  expect([tube.label, tube.data]).toEqual(['Rail', template(curveToMesh).data]);
  expect(file.document.edges).toEqual([{ id: 'spiral-curve-tube-curve', sourceNodeId: 'spiral', sourcePortId: 'curve', targetNodeId: 'tube', targetPortId: 'curve' }]);
  expect(reviewGeometryDocument(file.document, catalog)).toEqual({ errors: [], notices: [] });
  // Negative controls: what the library or the list does not have is named, and so is a connection the kinds refuse.
  const wrong = (change: (copy: PartList) => void) => () => { const copy = structuredClone(list); change(copy); return graphFromList(copy, catalog); };
  expect(wrong(copy => { copy.nodes[0]!.group = 'Helix'; })).toThrow('spiral: the Geometry Nodes library has no group Helix');
  expect(wrong(copy => { copy.nodes[0]!.settings = { twist: 1 }; })).toThrow('spiral: Spiral has no setting twist; it has start_radius');
  expect(wrong(copy => { copy.connections = [['spiral.mesh', 'tube.curve']]; })).toThrow('spiral has no output mesh; it has curve');
  expect(wrong(copy => { copy.connections = [['spring.curve', 'tube.curve']]; })).toThrow('The list has no node spring');
  expect(wrong(copy => { copy.nodes[1]!.id = 'spiral'; })).toThrow('The list names two nodes alike');
  expect(wrong(copy => { copy.nodes.push({ id: 'again', group: 'Curve to Mesh', x: 0, y: 0 }); copy.connections.push(['tube.mesh', 'again.curve']); }))
    .toThrow('Incompatible geometry connection: Rail (tube) → Mesh (geometry · mesh) cannot feed Curve to Mesh (again) → Curve (geometry · curve)');
});
