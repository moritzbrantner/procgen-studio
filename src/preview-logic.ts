// The preview pane's rules that need no browser: when it asks again, and how it says what ran.
type Node = { id: string; kind?: string; data?: unknown };
type Edge = { sourceNodeId: string; sourcePortId: string; targetNodeId: string; targetPortId: string };

/** One node of a preview's result: how it was made (`preview`, `reused`, `ordinary`, `starter`) and how long that took. */
export type PreviewStep = { node: string; label: string; ran: string; seconds: number; built?: boolean; buildSeconds?: number };

/** Seconds for a person to read: two decimals under ten, whole seconds from there. */
export const seconds = (value: number) => (value >= 10 ? `${Math.round(value)} s` : `${value.toFixed(2)} s`);

/** What ran for a preview, in words: the nodes made and how long each took, and how many were unchanged. */
export function describeSteps(steps: readonly PreviewStep[]): string {
  const made = steps.filter((step) => step.ran === "preview" || step.ran === "ordinary");
  const reused = steps.filter((step) => step.ran === "reused").length;
  const parts = made.map((step) => {
    const built = step.built && step.buildSeconds ? `, ${seconds(step.buildSeconds)} of it building its nodes` : "";
    return `${step.label} (${seconds(step.seconds)}${built}${step.ran === "ordinary" ? ", as an ordinary step" : ""})`;
  });
  const ran = parts.length > 0 ? `Ran ${parts.join(", ")}` : "Nothing ran";
  return reused > 0 ? `${ran}; ${reused} unchanged ${reused === 1 ? "node" : "nodes"} reused` : ran;
}

/**
 * What a node's preview depends on, as text: the node, every node it reads from, their settings and the wires between
 * them. The pane asks again when this changes and at no other time, so moving a node, renaming it or editing another
 * branch computes nothing. Undefined when the graph has no such node.
 */
export function previewSignature(document: { nodes: readonly Node[]; edges: readonly Edge[] }, nodeId: string): string | undefined {
  const nodes = new Map(document.nodes.map((node) => [node.id, node]));
  if (!nodes.has(nodeId)) {
    return undefined;
  }
  const read = new Set<string>();
  const next = [nodeId];
  while (next.length > 0) {
    const id = next.pop()!;
    if (read.has(id)) {
      continue;
    }
    read.add(id);
    for (const edge of document.edges) {
      if (edge.targetNodeId === id) {
        next.push(edge.sourceNodeId);
      }
    }
  }
  const text = (value: unknown) => JSON.stringify(value);
  return text([
    [...read].sort().map((id) => {
      const node = nodes.get(id);
      return node ? [id, node.kind, node.data ?? null] : [id];
    }),
    document.edges
      .filter((edge) => read.has(edge.targetNodeId))
      .map((edge) => text([edge.sourceNodeId, edge.sourcePortId, edge.targetNodeId, edge.targetPortId]))
      .sort(),
  ]);
}
