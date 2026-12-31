// What scripts/replace-node.ts does to a graph: the changeover (replaceGeometryNode) and then room for a node that grew
// (makeRoom), with no Blender and no producer. The two graphs are limestone-cliffs and landforms as they were before
// their cliffs changed over to Cliff (procgen-studio#89, commit 4169c26). The catalog is the listing fixture plus the
// two groups of that changeover by their interfaces, since the fixture's library has no group with more than five
// settings: Infinigen Cliff with its four and Cliff with its eleven, each with the one mesh output.
import { expect, test } from 'bun:test';
import { createGeometryCatalog, groupKind, replaceGeometryNode } from '../projects/geometry/catalog.ts';
import type { Listing } from '../projects/geometry/contract.ts';
import { makeRoom, nodeSize } from '../projects/geometry/place.ts';
import type { WorkflowDocument } from '../src/project.ts';
import type { SavedFile } from './graph.ts';

const fixture = (name: string) => Bun.file(new URL('../projects/geometry/' + name, import.meta.url)).json();
const listing: Listing = await fixture('listing-fixture.json');
const cliffs: SavedFile = await fixture('fixtures/limestone-cliffs-before-cliff.workflow.json');
const landforms: SavedFile = await fixture('fixtures/landforms-before-cliff.workflow.json');
const listed = (name: string) => listing.groups.find(group => group.name === name)!;
const terrain = (name: string, settings: string[]) => ({ ...listed('Curve to Mesh'), name, inputs: settings.map(setting => ({ ...listed('Spiral').inputs[0]!, name: setting })) });
const catalog = createGeometryCatalog({ ...listing, groups: [...listing.groups, terrain('Infinigen Cliff', ['Seed', 'Width', 'Height', 'Resolution']),
  terrain('Cliff', ['Seed', 'Width', 'Depth', 'Height', 'Detail', 'Features', 'Distortion', 'Foot', 'Plateau', 'Octaves', 'Smooth'])] });
const cliff = groupKind('Cliff');
// The settings #89 gave the cliff of limestone-cliffs.
const as89 = { settings: { seed: 42, width: 36, depth: 36, height: 15, detail: 0.3243 } };

/** Every pair of nodes whose boxes share some area, by this test's own comparison of the four edges. */
function overlapping(document: WorkflowDocument) {
  const boxes = document.nodes.map(node => ({ id: node.id, left: node.x, top: node.y, right: node.x + nodeSize(node).width, bottom: node.y + nodeSize(node).height }));
  return boxes.flatMap((a, index) => boxes.slice(index + 1)
    .filter(b => Math.min(a.right, b.right) > Math.max(a.left, b.left) && Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top))
    .map(b => [a.id, b.id]));
}
const places = (document: WorkflowDocument) => document.nodes.map(node => [node.id, node.x, node.y]);
const node = (document: WorkflowDocument, id: string) => document.nodes.find(item => item.id === id)!;

const fresh = (group: string) => ({ ...catalog.templates.find(item => item.kind === groupKind(group))!, id: group, x: 0, y: 0 });

test('a node is as large as the editor draws it', () => {
  // The boxes test/geometry.browser.ts measures in the editor: Curve to Mesh with four rows, Spiral with five.
  expect(nodeSize(fresh('Curve to Mesh'))).toEqual({ width: 264, height: 152 });
  expect(nodeSize(fresh('Spiral')).height).toBe(178);
  // A node with ports on one side only is narrower, a long label makes it wider up to 310 px, and a minimized node
  // is as wide as its label needs and one line high.
  expect(nodeSize(fresh('Spiral')).width).toBe(264);
  expect(nodeSize({ ...fresh('Spiral'), inputs: [] }).width).toBe(224);
  expect(nodeSize({ ...fresh('Spiral'), label: 'Stair rail of the north tower' }).width).toBe(310);
  expect(nodeSize({ ...fresh('Spiral'), label: 'Infinigen Cliff', minimized: true })).toEqual({ width: 225, height: 36 });
});

test('a node that grew moves the nodes it would cover down by the height it gained, and says so', () => {
  expect(overlapping(cliffs.document)).toEqual([]);
  const replaced = replaceGeometryNode(cliffs.document, catalog, 'terrain', cliff, as89);
  // The changeover alone is what #89 committed: Cliff is 182 px taller than the node it replaced and reaches from y 45
  // to 379, over the Boulder that starts at y 305. This is also the check's negative control: it sees that overlap.
  expect(places(replaced)).toEqual([['terrain', 50, 45], ['boulder', 50, 305], ['rock-field', 415, 45]]);
  expect(nodeSize(node(replaced, 'terrain')).height).toBe(334);
  expect(overlapping(replaced)).toEqual([['terrain', 'boulder']]);

  const before = structuredClone(replaced);
  const room = makeRoom(replaced, 'terrain', node(cliffs.document, 'terrain'));
  expect(replaced).toEqual(before);
  expect(overlapping(room.document)).toEqual([]);
  // Boulder keeps its distance of 108 px to the node above it. Rock Field stands beside them and stays.
  expect(places(room.document)).toEqual([['terrain', 50, 45], ['boulder', 50, 487], ['rock-field', 415, 45]]);
  expect(room.notices).toEqual(['Boulder (boulder) moved down by 182 px to y 487: Cliff (terrain) grew by 182 px and would have covered it.']);
  // Nothing but a place changed.
  const unplaced = (document: WorkflowDocument) => ({ ...document, nodes: document.nodes.map(item => ({ ...item, y: 0 })) });
  expect(unplaced(room.document)).toEqual(unplaced(replaced));
});

test('a node that moved pushes the nodes it would cover in turn, and no others', () => {
  // Boulder reaches from y 305 to 535. Under it a second one, far below a third, and one that lay over both already.
  const below = (id: string, y: number, x = 50) => ({ ...node(cliffs.document, 'boulder'), id, label: id, x, y });
  const crowded = { ...cliffs.document, nodes: [...cliffs.document.nodes, below('second', 560), below('far', 1100), below('across', 400, 300)] };
  expect(overlapping(crowded)).toEqual([['boulder', 'across'], ['second', 'across']]);
  const replaced = replaceGeometryNode(crowded, catalog, 'terrain', cliff, as89);
  const room = makeRoom(replaced, 'terrain', node(crowded, 'terrain'));
  expect(places(room.document)).toEqual([['terrain', 50, 45], ['boulder', 50, 487], ['rock-field', 415, 45], ['second', 50, 742], ['far', 50, 1100], ['across', 300, 400]]);
  expect(room.notices).toEqual([
    'Boulder (boulder) moved down by 182 px to y 487: Cliff (terrain) grew by 182 px and would have covered it.',
    'second (second) moved down by 182 px to y 742: Boulder (boulder) would have covered it.',
  ]);
  // The overlaps the graph came with are not this change's to settle: one stays, the other went with the move.
  expect(overlapping(room.document)).toEqual([['boulder', 'across']]);
});

test('nodes that stand side by side stay where they are, and the command says nothing', () => {
  const replaced = replaceGeometryNode(landforms.document, catalog, 'infinigen-cliff', cliff, { id: 'cliff' });
  expect(nodeSize(node(replaced, 'cliff')).height - nodeSize(node(landforms.document, 'infinigen-cliff')).height).toBe(182);
  const room = makeRoom(replaced, 'cliff', node(landforms.document, 'infinigen-cliff'));
  expect(room).toEqual({ document: replaced, notices: [] });
  expect(places(room.document)).toEqual([['cliff', 60, 60], ['terrain', 410, 60], ['infinigen-river', 760, 60]]);
  expect(overlapping(room.document)).toEqual([]);
  // Nor does a node that did not grow move anything, even with a node right under it: the same group again, and a
  // node that became smaller.
  const tight = { ...replaced, nodes: [...replaced.nodes, { ...node(replaced, 'terrain'), id: 'under', x: 60, y: 394 }] };
  const again = replaceGeometryNode(tight, catalog, 'cliff', cliff, { keep: true });
  expect(makeRoom(again, 'cliff', node(tight, 'cliff'))).toEqual({ document: again, notices: [] });
  expect(makeRoom(tight, 'cliff', { ...node(tight, 'cliff'), inputs: [...node(tight, 'cliff').inputs!, ...node(tight, 'terrain').inputs!] })).toEqual({ document: tight, notices: [] });
});

test('a node that grew sideways over a neighbour is named, since moving the neighbour down would not clear it', () => {
  // Rock Field 20 px right of the old node's 264 px. A label of 27 letters makes the new one 310 px wide.
  const close = { ...cliffs.document, nodes: cliffs.document.nodes.map(item => item.id === 'rock-field' ? { ...item, x: 334 } : item) };
  expect(overlapping(close)).toEqual([]);
  const replaced = replaceGeometryNode(close, catalog, 'terrain', cliff, { ...as89, label: 'Limestone cliff of the west' });
  const room = makeRoom(replaced, 'terrain', node(close, 'terrain'));
  expect(places(room.document)).toEqual([['terrain', 50, 45], ['boulder', 50, 487], ['rock-field', 334, 45]]);
  expect(overlapping(room.document)).toEqual([['terrain', 'rock-field']]);
  expect(room.notices).toEqual([
    'Boulder (boulder) moved down by 182 px to y 487: Limestone cliff of the west (terrain) grew by 182 px and would have covered it.',
    'Limestone cliff of the west (terrain) now lies over Rock Field (rock-field), which it did not before. Move one of them in the editor.',
  ]);
});
