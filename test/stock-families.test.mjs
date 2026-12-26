import { test, expect } from 'bun:test';
import { linkFamilies, expandFamilies } from '../projects/geometry/stock-families.mjs';
const generate = (...args) => {
  const result = Bun.spawnSync(['python3', '-B', 'projects/geometry/steampunk/kit.py', ...args]);
  if (result.exitCode) throw new Error(result.stderr.toString());
  return JSON.parse(result.stdout.toString());
};

test('shared window changes reach houses, instance changes stay local', () => {
  const parts = generate();
  const linked = linkFamilies(parts);
  expect(expandFamilies(linked)).toEqual(parts);
  const sash = linked.assemblies.find((p) => p.id === 'sash');
  const instance = sash.instances.find((n) => linked.definitions[n.definition].label === 'Sill');
  const shared = linked.definitions[instance.definition];
  shared.revision++;
  shared.settings.tile = 2;
  instance.overrides = { tile: 3 };
  const changed = expandFamilies(linked);
  const sill = (id) => changed.find((p) => p.id === id).nodes.find((n) => n.label === 'Sill').settings.tile;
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
  const home = parts.find((p) => p.id === 'townhouse-inside');
  expect(home.nodes.filter((n) => n.label === 'Storey')).toHaveLength(3);
  expect(home.nodes.filter((n) => n.group === 'Part Bounds')).toHaveLength(50);
  expect(home.nodes.find((n) => n.id === 'display').settings.scale).toEqual([1.1, 1.05, 1]);
});

test('ambiguous instances and dangling or repeated ports are rejected before expansion', () => {
  const part = generate().find((item) => item.id === 'sash');
  const library = linkFamilies([part]);
  const assembly = library.assemblies[0];
  const [from, to] = assembly.connections[0];
  assembly.connections.push([from, 'missing.input']);
  expect(() => expandFamilies(library)).toThrow('Unknown wire endpoint');
  assembly.connections.pop();
  assembly.connections.push([from, to]);
  expect(() => expandFamilies(library)).toThrow('Duplicate wire');
  part.nodes.push(part.nodes[0]);
  expect(() => linkFamilies([part])).toThrow('Duplicate instance');
});

test('nested edits retain hidden consumers, distinguish overrides and reject ambiguous library state', async () => {
  const { focusBranch, mergeBranch, editFamily, dependents } = await import('../projects/geometry/family-document.mjs');
  const source = linkFamilies(generate());
  const sash = source.assemblies.find(a => a.id === 'sash');
  const sill = sash.instances.find(n => source.definitions[n.definition].label === 'Sill');
  const base = { nodes: sash.instances.map(n => ({ id: n.id, kind: n.definition, data: source.definitions[n.definition].settings })),
    edges: sash.connections.map(([a,b], i) => ({ id: String(i), sourceNodeId: a.split('.')[0], targetNodeId: b.split('.')[0] })) };
  const branch = focusBranch(base, sill.id);
  expect(branch.nodes.map(n => n.id)).toEqual([sill.id]);
  const edited = mergeBranch(base, branch, { ...branch, nodes: [{ ...branch.nodes[0], data: { ...branch.nodes[0].data, tile: 2 } }] });
  expect(edited.edges).toEqual(base.edges);
  expect(dependents(source, sill.definition)).toContain('beacon');
  const local = editFamily(source, 'sash', base, edited, 'local');
  expect(local.definitions[sill.definition]).toEqual(source.definitions[sill.definition]);
  const shared = editFamily(source, 'sash', base, edited, 'shared');
  expect(shared.definitions[sill.definition].revision).toBe(2);
  expect(shared.definitions[sill.definition].settings.tile).toBe(2);
  expect(source.definitions[sill.definition].revision).toBe(1);
  const broken = structuredClone(source);
  broken.assemblies[0].id = '../escape';
  expect(() => expandFamilies(broken)).toThrow('assembly');
  expect(() => mergeBranch(base, branch, { ...branch, nodes: [] })).toThrow();
});

import { texelDensity, referenceLevel, mipBytes } from '../projects/geometry/stock-metrics.mjs';
test('reference distance and texture density support tiled, mirrored and collapsed charts', () => {
  const density = (uv, c=[0,1,0]) => texelDensity([0,0,0],[1,0,0],c,[0,0],[1,0],uv,256,256);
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
  const count = (id, label) => rooms.find(p=>p.id === id+'-inside').nodes.filter(n => n.label===label).length;
  expect(count('townhouse','East room')).toBe(2);
  expect(count('townhouse','Pump cellar')).toBe(1);
  expect(count('townhouse','Staircase')).toBe(1);
  expect(count('townhouse','Roof truss')).toBe(1);
  expect(count('emporium','East room')).toBe(3);
  expect(count('emporium','Pump cellar')).toBe(0);
  expect(count('beacon','East room')).toBe(0);
  expect(expandFamilies(linkFamilies(rooms))).toEqual(rooms);
});
