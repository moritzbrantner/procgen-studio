// Where the nodes of a saved graph stand: the box the editor draws for a node, and room for a node that grew. Pure, for
// the scripts that change saved graphs and for the host tests.
import type { WorkflowDocument, WorkflowNode } from '../../src/project.ts';

type Box = { x: number; y: number; width: number; height: number };

/**
 * The size the editor draws a node at, in canvas pixels. Workflow Editor computes it in getWorkflowEditorLayoutNodeSize
 * (src/core-node-metrics.ts), which its built package does not export, so its numbers are repeated here and nowhere
 * else: the header and the rows from graph-editor's src/node-metrics.ts as it lays a node out without port column
 * headers, the widths from Workflow Editor's src/core-node-layout.ts and src/core-rendered-node-size.ts, all at the
 * revision in producers.json. test/geometry.browser.ts measures Curve to Mesh at 264 × 152 and Spiral 178 high in the
 * editor, and test/replace-node.test.ts holds this function to the same numbers. Not covered: the editor's own json.*
 * value nodes, which have a body of their own and which no Geometry graph holds.
 */
export function nodeSize(node: WorkflowNode): { width: number; height: number } {
  if (node.variant === 'compact') {
    return { width: 240, height: 48 };
  }
  const title = Math.max(192, 112 + Math.ceil([...node.label].length * 7.5));
  if (node.minimized === true) {
    return { width: title, height: 36 };
  }
  const inputs = node.inputs?.length ?? 0, outputs = node.outputs?.length ?? 0, rows = Math.max(inputs, outputs, 1);
  return {
    // A node with ports on one side only needs no room for a second column.
    width: Math.min(310, Math.max(inputs && outputs ? 264 : 224, title)),
    // The header, a line for a package label, 12 px around the ports, 24 px a row and 2 px between two rows.
    height: 38 + (node.packageLabel ? 18 : 0) + 12 + rows * 24 + (rows - 1) * 2,
  };
}

const boxOf = (node: WorkflowNode): Box => ({ x: node.x, y: node.y, ...nodeSize(node) });
/** Whether two boxes share any area. Boxes that only touch do not. */
const overlap = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * `document` with room for its node `id`, which was `was` before it changed and stands where `was` stood. When the
 * node became taller, every node it now covers and did not cover before moves down by the height gained, which keeps
 * its distance to the node above it, and so does every node that a moved one would cover in turn. Nothing else moves:
 * not a node beside it, not one the old node lay over already, and nothing at all when the node did not grow. Returns
 * the input document itself when nothing moved, otherwise a copy, with one notice per moved node and one per pair of
 * nodes that overlap now and did not before, which only a node that became wider leaves behind. Arranging a whole
 * graph is the editor's "Arrange all", not this.
 */
export function makeRoom(document: WorkflowDocument, id: string, was: WorkflowNode): { document: WorkflowDocument; notices: string[] } {
  const nodes = document.nodes, grown = nodes.findIndex(node => node.id === id);
  if (grown < 0) {
    throw new Error(`The graph has no node ${id}`);
  }
  const before = nodes.map((node, index) => boxOf(index === grown ? was : node)), after = nodes.map(boxOf);
  const gained = after[grown]!.height - before[grown]!.height;
  const newlyOver = (a: number, b: number) => overlap(after[a]!, after[b]!) && !overlap(before[a]!, before[b]!);
  const name = (index: number) => `${nodes[index]!.label} (${nodes[index]!.id})`;
  const notices: string[] = [];
  // A node moves once, and by the same distance as the one that pushed it, so two moved nodes keep their places to
  // each other. Each moved node is asked in turn what it would cover.
  const moved = new Set<number>(), pushers = gained > 0 ? [grown] : [];
  for (const pusher of pushers) {
    for (const index of nodes.keys()) {
      if (index === grown || moved.has(index) || !newlyOver(pusher, index)) {
        continue;
      }
      const down = { ...after[index]!, y: after[index]!.y + gained };
      // A node the grown one reaches from the side is still under it after the move, so it stays and is named below.
      if (overlap(after[pusher]!, down)) {
        continue;
      }
      after[index] = down;
      moved.add(index);
      pushers.push(index);
      notices.push(`${name(index)} moved down by ${gained} px to y ${down.y}: ${name(pusher)} ${pusher === grown ? `grew by ${gained} px and ` : ''}would have covered it.`);
    }
  }
  for (const first of nodes.keys()) {
    for (const second of nodes.keys()) {
      // Each pair once, the changed node first.
      const ordered = first !== second && (first === grown || first < second && second !== grown);
      if (ordered && newlyOver(first, second)) {
        notices.push(`${name(first)} now lies over ${name(second)}, which it did not before. Move one of them in the editor.`);
      }
    }
  }
  return { document: moved.size ? { ...document, nodes: nodes.map((node, index) => moved.has(index) ? { ...node, y: after[index]!.y } : node) } : document, notices };
}
