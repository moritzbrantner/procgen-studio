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
