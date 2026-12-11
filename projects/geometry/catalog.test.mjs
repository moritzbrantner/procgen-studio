// Templates from library interfaces, port typing, drift review and request building (no Blender, no producer, no
// sibling checkouts). listing-fixture.json is Asset Tooling's real listGeometryNodeGroups() output for the library of
// moritzbrantner/asset-tooling#1103 (d8b35d73) on Blender 5.3.0; test/geometry.integration.mjs checks the live one.
import { expect, test } from 'bun:test';
import {
  catalogNotices, createGeometryCatalog, geometryCatalogSource, geometryType, groupKind, groupRequest, libraryKey, outputStem,
  reviewGeometryDocument, socketKey, starterKind,
} from './catalog.mjs';

const listing = await Bun.file(new URL('./listing-fixture.json', import.meta.url)).json();
const saved = await Bun.file(new URL('./workflow.json', import.meta.url)).json();
const catalog = createGeometryCatalog(listing);
const template = kind => catalog.templates.find(item => item.kind === kind);
const curveToMesh = groupKind('Curve to Mesh');
const changed = edit => { const copy = structuredClone(listing); edit(copy); return createGeometryCatalog(copy); };
const group = (copy, name) => copy.groups.find(item => item.name === name);

test('every supported library group becomes a palette template with typed ports and inspector fields', () => {
  expect(catalog.library).toEqual({ id: 'asset-tooling.geometry-nodes', version: 1, sha256: listing.library.sha256 });
  expect(catalog.groups.map(item => item.name)).toEqual(['Scatter on Surface', 'Curve to Mesh', 'Boolean Cut']);
  expect(catalog.unsupported).toEqual([]);
  expect(catalog.templates.map(item => item.kind)).toEqual([
    'geometry-nodes.group.scatter-on-surface', 'geometry-nodes.group.curve-to-mesh', 'geometry-nodes.group.boolean-cut', starterKind,
    'geometry.value.float', 'geometry.value.int', 'geometry.value.boolean', 'geometry.value.vector', 'geometry.value.rgba', 'geometry.value.string',
  ]);
  const tube = template(curveToMesh);
  expect(tube.label).toBe('Curve to Mesh');
  expect(tube.description).toMatch(/Sweep a round profile/);
  // Every input is a port: geometry and values alike. A value port's ID is its setting's path.
  expect(tube.inputs.map(port => [port.id, port.label, port.badge, port.type.kind])).toEqual([
    ['curve', 'Curve', 'geometry', 'object'], ['radius', 'Radius', 'float', 'number'],
    ['resolution', 'Resolution', 'integer', 'number'], ['fill_caps', 'Fill Caps', 'boolean', 'boolean'],
  ]);
  expect(tube.inputs.every(port => port.optional === true)).toBe(true);
  expect(tube.outputs).toEqual([{ id: 'mesh', label: 'Mesh', type: geometryType, badge: 'geometry', description: 'The swept tube mesh.' }]);
  expect(tube.inspectorFields.map(field => [field.path, field.kind, field.defaultValue, field.min, field.max])).toEqual([
    ['radius', 'number', 0.1, 0.001, 100], ['resolution', 'number', 8, 3, 256], ['fill_caps', 'boolean', false, undefined, undefined],
  ]);
  expect(tube.inspectorFields[0].description).toContain('Tube radius in metres.');
  expect(tube.data).toEqual({ [libraryKey]: catalog.library, radius: 0.1, resolution: 8, fill_caps: false });
  const scatter = template(groupKind('Scatter on Surface'));
  expect(scatter.inputs.filter(port => port.badge === 'geometry').map(port => port.id)).toEqual(['surface', 'instance']);
  expect(scatter.outputs.map(port => port.id)).toEqual(['points', 'instances']);
  expect(scatter.inspectorFields.map(field => field.path)).toEqual(['density', 'seed', 'instance_scale', 'align_to_normal']);
  // Booleans and Mesh in and out of Boolean Cut: an input and an output may share a name.
  expect(template(groupKind('Boolean Cut')).inputs.map(port => port.id)).toEqual(['mesh', 'cutter', 'hole_tolerant']);
  expect(template(groupKind('Boolean Cut')).outputs.map(port => port.id)).toEqual(['mesh']);
});

test('port types connect geometry to geometry and values to values only', () => {
  const ports = catalog.templates.flatMap(item => [...item.inputs, ...item.outputs]);
  const geometry = ports.filter(port => port.badge === 'geometry');
  expect(geometry.length).toBeGreaterThan(0);
  expect(geometry.every(port => JSON.stringify(port.type) === JSON.stringify(geometryType))).toBe(true);
  expect(ports.filter(port => port.badge !== 'geometry').every(port => port.type.kind !== 'object')).toBe(true);
  expect(template('geometry.value.float').outputs[0].type).toEqual({ kind: 'number' });
  expect(template('geometry.value.vector').outputs[0].type).toEqual({ kind: 'array', element: { kind: 'number' } });
  expect(template(starterKind).outputs[0].type).toEqual(geometryType);
  expect(template(starterKind).inspectorFields[0].options.map(option => option.value)).toEqual(['arch-curve', 'cutter-block']);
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
    name: 'Paint', description: 'Assign a material.', supported: false, diagnostics: ["Paint: input socket 'Finish' has unsupported type MATERIAL"],
    inputs: [{ name: 'Geometry', type: 'GEOMETRY', supported: true }, { name: 'Finish', type: 'MATERIAL', supported: false }],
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
  expect(wider.groups.map(item => item.name)).toEqual(['Scatter on Surface', 'Curve to Mesh', 'Boolean Cut']);
  expect(wider.unsupported).toEqual([
    { name: 'Paint', kind: 'geometry-nodes.group.paint', diagnostics: ["Paint: input socket 'Finish' has unsupported type MATERIAL", "input socket 'Finish' has unsupported type MATERIAL"] },
    { name: 'Measure', kind: 'geometry-nodes.group.measure', diagnostics: ["output socket 'Area' is FLOAT, not geometry"] },
    { name: 'Clash', kind: 'geometry-nodes.group.clash', diagnostics: ["input sockets 'A b' and 'A-b' both become the port a_b"] },
  ]);
  expect(catalogNotices(wider)[0]).toBe("Not in the palette: the library group 'Paint' cannot run in Studio: Paint: input socket 'Finish' has unsupported type MATERIAL; input socket 'Finish' has unsupported type MATERIAL.");
  // A saved graph that uses a group which became unsupported is refused with the diagnostic and its values.
  const document = { nodes: [{ id: 'paint', kind: 'geometry-nodes.group.paint', label: 'Paint', data: { [libraryKey]: wider.library, gloss: 0.4 } }], edges: [] };
  expect(reviewGeometryDocument(document, wider).errors).toEqual([
    "Paint (paint): the library group can no longer run in Studio: Paint: input socket 'Finish' has unsupported type MATERIAL; input socket 'Finish' has unsupported type MATERIAL. Its saved settings are kept in the file: gloss = 0.4.",
  ]);
  expect(() => createGeometryCatalog({ ...listing, schema: 'other' })).toThrow(/geometry-nodes-library-v1/);
  expect(() => createGeometryCatalog({ ...listing, library: { id: 'x', version: 1, sha256: 'short' } })).toThrow(/identity/);
});

test('the committed starter workflow matches the library interfaces it was saved against', () => {
  expect(reviewGeometryDocument(saved.document, catalog)).toEqual({ errors: [], notices: [] });
  const kinds = saved.document.nodes.map(node => node.kind);
  expect(kinds).toEqual([starterKind, curveToMesh, starterKind, groupKind('Boolean Cut'), groupKind('Scatter on Surface')]);
  expect(saved.document.edges.map(edge => `${edge.sourceNodeId}.${edge.sourcePortId}>${edge.targetNodeId}.${edge.targetPortId}`)).toEqual([
    'arch.geometry>tube.curve', 'tube.mesh>cut.mesh', 'cutter.geometry>cut.cutter', 'cut.mesh>scatter.surface',
  ]);
});

test('drift: an added, removed or retyped socket, a removed group and a changed library digest are reported, values kept', () => {
  const drifted = changed(copy => {
    const tube = group(copy, 'Curve to Mesh');
    tube.inputs.push({ name: 'Twist', identifier: 'Socket_9', type: 'FLOAT', description: 'Twist.', default: 0, min: null, max: null, subtype: null, supported: true });
    const cut = group(copy, 'Boolean Cut');
    cut.inputs = cut.inputs.filter(socket => socket.name !== 'Hole Tolerant');
    group(copy, 'Scatter on Surface').inputs.find(socket => socket.name === 'Seed').type = 'FLOAT';
    copy.library.sha256 = 'b'.repeat(64);
  });
  const { errors, notices } = reviewGeometryDocument(saved.document, drifted);
  expect(errors).toEqual([
    "Curve to Mesh (tube): the library group's interface changed since this graph was saved: input 'Twist' (float, default 0) was added. Replace the node from the palette and re-enter the values you want to keep.",
    "Boolean Cut (cut): the library group's interface changed since this graph was saved: input 'Hole Tolerant' (boolean) was removed (saved value false kept in the file). Replace the node from the palette and re-enter the values you want to keep.",
    "Scatter on Surface (scatter): the library group's interface changed since this graph was saved: input 'Seed' changed from integer to float (saved value 3 kept in the file). Replace the node from the palette and re-enter the values you want to keep.",
  ]);
  expect(notices).toHaveLength(3);
  expect(notices[0]).toBe(`Curve to Mesh (tube): saved against asset-tooling.geometry-nodes v1 (${listing.library.sha256.slice(0, 12)}); the library is now asset-tooling.geometry-nodes v1 (bbbbbbbbbbbb).`);

  // Only the digest changed: the graph still runs, with a notice per group node.
  const digest = reviewGeometryDocument(saved.document, changed(copy => { copy.library.sha256 = 'c'.repeat(64); }));
  expect(digest.errors).toEqual([]);
  expect(digest.notices).toHaveLength(3);
  expect(digest.notices[2]).toMatch(/^Scatter on Surface \(scatter\): saved against .* \(cccccccccccc\)\. The group's interface is unchanged, but its geometry may differ\.$/);
  const version = reviewGeometryDocument(saved.document, changed(copy => { copy.library.version = 2; }));
  expect(version.errors).toEqual([]);
  expect(version.notices[0]).toMatch(/v1 .* is now asset-tooling.geometry-nodes v2/);

  // A group removed from the library, and a renamed output.
  const removed = reviewGeometryDocument(saved.document, changed(copy => { copy.groups = copy.groups.filter(item => item.name !== 'Curve to Mesh'); }));
  expect(removed.errors).toEqual(['Curve to Mesh (tube): the Geometry Nodes library no longer has this group. Its saved settings are kept in the file: radius = 0.25, resolution = 16, fill_caps = true.']);
  const renamed = reviewGeometryDocument(saved.document, changed(copy => { group(copy, 'Boolean Cut').outputs[0].name = 'Result'; }));
  expect(renamed.errors[0]).toContain("output 'Mesh' (geometry) was removed; output 'Result' (geometry) was added");

  // A setting without a socket is reported, not dropped.
  const extra = structuredClone(saved.document);
  extra.nodes.find(node => node.id === 'tube').data.taper = 0.5;
  expect(reviewGeometryDocument(extra, catalog).errors).toEqual([expect.stringContaining('the setting taper = 0.5 has no input socket')]);
  // The review never changes the document.
  expect(extra.nodes.find(node => node.id === 'tube').data.taper).toBe(0.5);
});

test('builds the producer request from settings, connected values and connected geometry', () => {
  const scatter = catalog.groups.find(item => item.name === 'Scatter on Surface');
  const node = saved.document.nodes.find(item => item.id === 'scatter');
  expect(groupRequest(scatter, node, { surface: { kind: 'geometry', glb: 'outputs/cut.glb', sidecar: 'outputs/cut.geometry.json' } }, '5.3.0')).toEqual({
    schemaVersion: 1, group: 'Scatter on Surface', blenderVersion: '5.3.0',
    values: { Density: 40, Seed: 3, 'Instance Scale': 1, 'Align to Normal': true },
    geometry: { Surface: { glb: 'outputs/cut.glb', sidecar: 'outputs/cut.geometry.json' }, Instance: null },
  });
  // A connected value replaces the node's own setting; a starter mesh without a sidecar sends only its GLB.
  expect(groupRequest(scatter, node, { seed: 12, instance: { kind: 'geometry', glb: 'outputs/block.glb', sidecar: null } })).toEqual({
    schemaVersion: 1, group: 'Scatter on Surface',
    values: { Density: 40, Seed: 12, 'Instance Scale': 1, 'Align to Normal': true },
    geometry: { Surface: null, Instance: { glb: 'outputs/block.glb' } },
  });
  // A setting missing from an older node is left to the producer's default.
  expect(groupRequest(scatter, { ...node, data: { density: 5 } }).values).toEqual({ Density: 5 });
  expect(() => groupRequest(scatter, node, { surface: 4 })).toThrow("Scatter on Surface: input 'Surface' expects geometry");
});

test('the editor catalog source carries the templates and the review', async () => {
  const source = geometryCatalogSource(catalog, new URL('./catalog.mjs', import.meta.url).pathname);
  const path = new URL('./.catalog-source.test-generated.mjs', import.meta.url).pathname;
  await Bun.write(path, source);
  try {
    const module = await import(path);
    expect(module.nodeTemplates).toEqual(catalog.templates);
    expect(module.knownKind('geometry-nodes.group.gone')).toBe(true);
    expect(module.knownKind('settlement.showcase')).toBe(false);
    expect(module.reviewDocument(saved.document)).toEqual([]);
    expect(module.upgradeDocument(saved.document)).toBe(saved.document);
  } finally { await Bun.file(path).delete(); }
});
