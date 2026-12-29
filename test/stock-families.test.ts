import { test, expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import { linkFamilies, expandFamilies } from '../projects/geometry/stock-families.ts';
import { readFinishes } from '../projects/geometry/stock-palette.ts';
import { checkSurfaceFamily } from '../projects/geometry/steampunk/family.ts';
import { stockKit } from '../projects/geometry/steampunk/kit.ts';
import type { WorkflowDocument } from '../src/project.ts';
import type { Vec3 } from './geometry-glb.ts';
const generate = (family?: string) => stockKit(family && JSON.parse(readFileSync(family, 'utf8')));

// The digests are of what the Python kit wrote before it was ported. Definition IDs hash this text, so a saved
// families.json only links to a rebuilt kit while it stays the same. Change a digest with a deliberate recipe change.
test.each([
  [undefined, '67777e8ad0b77387038c66241cc1bb06f2ba39994503b33a4102333bca1a6ffc'],
  ['projects/geometry/steampunk/foundry.json', '70cbbb1c26dc9f8bcaee4961b25e2501097af1b296d7e598d7dc0fa1034716c9'],
  ['projects/geometry/steampunk/quayside.json', '9ca23e68c4fdf68503bc3bb4163fb1b73045042d080e2625e0b5df2ac29bafab'],
])('the kit for %p has the text it always had', (family, digest) => {
  expect(new Bun.CryptoHasher('sha256').update(JSON.stringify(generate(family))).digest('hex')).toBe(digest);
});

test('a family profile with an unknown setting, a value out of range or an unreachable cellar is refused', () => {
  const refused = (defaults: object, overrides = {}) => { try { stockKit({ version: 1, defaults, overrides }); return 'accepted'; } catch (error) { return (error as Error).message; } };
  expect(refused({ width: 6, floors: 5, interior: true })).toBe('accepted');
  expect(refused({ width: 6.1 })).toBe('Invalid width');
  expect(refused({ floors: 2.5 })).toBe('Invalid floors');
  expect(refused({ floors: true })).toBe('Invalid floors');
  expect(refused({ layers: { rain: 1.2 } })).toBe('Invalid finish layer rain');
  expect(refused({ style: 'castle' })).toBe('Unknown setting or value: style');
  expect(refused({ cellar: true })).toBe('A cellar needs an enterable wing');
  expect(refused({}, { shed: { seed: 1 } })).toBe('Unknown family: shed');
  expect(() => stockKit({ version: 2 })).toThrow('version 1');
  expect(checkSurfaceFamily({ version: 1, defaults: { weather: .5 } }).defaults).toEqual({ weather: .5 });
  expect(() => checkSurfaceFamily({ version: 1, defaults: { floors: 3 } })).toThrow('Apply layout settings before linking');
});

test('the finish menu keeps the order of the stock palette, and drops a palette it cannot read in full', () => {
  const source = 'PORTS = 1\nFINISHES = {\n    "Oak": (.32, .134, .05), "Lamp": (1.0, .426, .105),\n    "Pitch": (0, .003, .044),\n}\n';
  expect(readFinishes(source)).toEqual([{ name: 'Oak', colour: '#99663f' }, { name: 'Lamp', colour: '#ffaf5b' }, { name: 'Pitch', colour: '#000a3b' }]);
  expect(readFinishes(source.replace('(1.0, .426, .105)', 'LAMP'))).toEqual([]);
  expect(readFinishes('PORTS = 1')).toEqual([]);
});

test('shared window changes reach houses, instance changes stay local', () => {
  const parts = generate();
  const linked = linkFamilies(parts);
  expect(expandFamilies(linked)).toEqual(parts);
  const sash = linked.assemblies.find((p) => p.id === 'sash')!;
  const instance = sash.instances.find((n) => linked.definitions[n.definition]!.label === 'Sill')!;
  const shared = linked.definitions[instance.definition]!;
  shared.revision++;
  shared.settings.tile = 2;
  instance.overrides = { tile: 3 };
  const changed = expandFamilies(linked);
  const sill = (id: string) => changed.find((p) => p.id === id)!.nodes.find((n) => n.label === 'Sill')!.settings!.tile;
  expect(sill('sash')).toBe(3);
  expect(sill('townhouse')).toBe(2);
  expect(sill('beacon')).toBe(2);
  delete linked.definitions[instance.definition];
  expect(() => expandFamilies(linked)).toThrow('Missing definition');
});

test('family controls change variants, floor count and linked proxies', () => {
  const parts = generate('projects/geometry/steampunk/foundry.json');
  expect(parts.some((p) => p.id === 'townhouse')).toBe(false);
  expect(parts.some((p) => p.id === 'emporium-inside')).toBe(false);
  const home = parts.find((p) => p.id === 'townhouse-inside')!;
  expect(home.nodes.filter((n) => n.label === 'Storey')).toHaveLength(3);
  expect(home.nodes.filter((n) => n.group === 'Part Bounds')).toHaveLength(50);
  expect(home.nodes.find((n) => n.id === 'display')!.settings!.scale).toEqual([1.1, 1.05, 1]);
});

test('ambiguous instances and dangling or repeated ports are rejected before expansion', () => {
  const part = generate().find((item) => item.id === 'sash')!;
  const library = linkFamilies([part]);
  const assembly = library.assemblies[0]!;
  const [from, to] = assembly.connections[0]!;
  assembly.connections.push([from, 'missing.input']);
  expect(() => expandFamilies(library)).toThrow('Unknown wire endpoint');
  assembly.connections.pop();
  assembly.connections.push([from, to]);
  expect(() => expandFamilies(library)).toThrow('Duplicate wire');
  part.nodes.push(part.nodes[0]!);
  expect(() => linkFamilies([part])).toThrow('Duplicate instance');
});

test('nested edits retain hidden consumers, distinguish overrides and reject ambiguous library state', async () => {
  const { focusBranch, mergeBranch, editFamily, dependents } = await import('../projects/geometry/family-document.ts');
  const source = linkFamilies(generate());
  const sash = source.assemblies.find(a => a.id === 'sash')!;
  const sill = sash.instances.find(n => source.definitions[n.definition]!.label === 'Sill')!;
  // The editor's own graph also has labels, places and ports, which these edits leave alone.
  const base = { nodes: sash.instances.map(n => ({ id: n.id, kind: n.definition, data: source.definitions[n.definition]!.settings })),
    edges: sash.connections.map(([a,b], i) => ({ id: String(i), sourceNodeId: a.split('.')[0], targetNodeId: b.split('.')[0] })) } as unknown as WorkflowDocument;
  const branch = focusBranch(base, sill.id);
  expect(branch.nodes.map(n => n.id)).toEqual([sill.id]);
  const edited = mergeBranch(base, branch, { ...branch, nodes: [{ ...branch.nodes[0]!, data: { ...branch.nodes[0]!.data, tile: 2 } }] });
  expect(edited.edges).toEqual(base.edges);
  expect(dependents(source, sill.definition)).toContain('beacon');
  const local = editFamily(source, 'sash', base, edited, 'local');
  expect(local.definitions[sill.definition]).toEqual(source.definitions[sill.definition]);
  const shared = editFamily(source, 'sash', base, edited, 'shared');
  expect(shared.definitions[sill.definition]!.revision).toBe(2);
  expect(shared.definitions[sill.definition]!.settings.tile).toBe(2);
  expect(source.definitions[sill.definition]!.revision).toBe(1);
  const broken = structuredClone(source);
  broken.assemblies[0]!.id = '../escape';
  expect(() => expandFamilies(broken)).toThrow('assembly');
  expect(() => mergeBranch(base, branch, { ...branch, nodes: [] })).toThrow();
});

import { texelDensity, referenceLevel, mipBytes } from '../projects/geometry/stock-metrics.ts';
test('reference distance and texture density support tiled, mirrored and collapsed charts', () => {
  const density = (uv: [number,number], c: Vec3=[0,1,0]) => texelDensity([0,0,0],[1,0,0],c,[0,0],[1,0],uv,256,256);
  expect(density([0,4])).toBe(512);
  expect(density([0,-1])).toBe(256);
  expect(density([0,0])).toBe(0);
  expect(density([0,1],[0,0,0])).toBeNull();
  expect(mipBytes(4)).toBe(84);
  const levels = [{referenceMaxDistance:10},{referenceMaxDistance:null}];
  expect(referenceLevel(levels,9.99)).toBe(0);
  expect(referenceLevel(levels,10)).toBe(1);
  expect(() => referenceLevel(levels,-1)).toThrow();
});

test('connected wings reuse the staircase and remove solid walls on both sides of a portal', () => {
  const parts = generate('projects/geometry/steampunk/quayside.json');
  const rooms = parts.filter(p => p.id.endsWith('-inside'));
  const count = (id: string, label: string) => rooms.find(p=>p.id === id+'-inside')!.nodes.filter(n => n.label===label).length;
  expect(count('townhouse','East room')).toBe(2);
  expect(count('townhouse','Pump cellar')).toBe(1);
  expect(count('townhouse','Staircase')).toBe(1);
  expect(count('townhouse','Roof truss')).toBe(1);
  expect(count('emporium','East room')).toBe(3);
  expect(count('emporium','Pump cellar')).toBe(0);
  expect(count('beacon','East room')).toBe(0);
  expect(expandFamilies(linkFamilies(rooms))).toEqual(rooms);
});
