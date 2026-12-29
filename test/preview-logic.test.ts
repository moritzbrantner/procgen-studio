// When the preview pane asks again: only when something the previewed node depends on changed.
import { expect, test } from "bun:test";
import { describeSteps, previewSignature } from "../src/preview-logic";

const saved = await Bun.file(new URL("../projects/geometry/workflow.json", import.meta.url)).json();
type Document = { nodes: { id: string; kind: string; label?: string; x?: number; y?: number; data: Record<string, unknown> }[]; edges: Record<"sourceNodeId" | "sourcePortId" | "targetNodeId" | "targetPortId", string>[] };
const edited = (edit: (document: Document) => void) => {
  const document = structuredClone(saved.document) as Document;
  edit(document);
  return document;
};
const node = (document: Document, id: string) => document.nodes.find((item) => item.id === id)!;

test("a preview is asked for again when the node or something it reads from changes, and for nothing else", () => {
  const cut = previewSignature(saved.document, "cut");
  expect(cut).toBeString();
  expect(previewSignature(saved.document, "missing")).toBeUndefined();
  // Its own setting, an upstream setting and a wire into it or above it: asked again.
  expect(previewSignature(edited((document) => { node(document, "cut").data.solver = "changed"; }), "cut")).not.toBe(cut);
  expect(previewSignature(edited((document) => { node(document, "spiral").data.turns = 9; }), "cut")).not.toBe(cut);
  expect(previewSignature(edited((document) => { document.edges = document.edges.filter((edge) => edge.targetNodeId !== "tube"); }), "cut")).not.toBe(cut);
  expect(previewSignature(edited((document) => { document.edges.find((edge) => edge.targetNodeId === "cut" && edge.targetPortId === "cutter")!.sourcePortId = "other"; }), "cut")).not.toBe(cut);
  // A node after it, another branch, a move and a new name: not asked again.
  expect(previewSignature(edited((document) => { node(document, "scatter").data.density = 99; }), "cut")).toBe(cut);
  expect(previewSignature(edited((document) => { node(document, "blocks").data.scale = 3; }), "cut")).toBe(cut);
  expect(previewSignature(edited((document) => { Object.assign(node(document, "spiral"), { x: 900, y: 500, label: "Coil" }); }), "cut")).toBe(cut);
  expect(previewSignature(edited((document) => { document.edges.reverse(); document.nodes.reverse(); }), "cut")).toBe(cut);
  expect(previewSignature(edited((document) => { document.nodes.push({ id: "loose", kind: "geometry.starter", data: { geometry: "arch-curve" } }); }), "cut")).toBe(cut);
  // The node's own signature covers less than a later node's.
  expect(previewSignature(edited((document) => { node(document, "cut").data.solver = "changed"; }), "tube")).toBe(previewSignature(saved.document, "tube"));
});

test("what ran is told with the nodes made, their seconds and the nodes reused", () => {
  expect(describeSteps([{ node: "house", label: "Town House", ran: "preview", seconds: 0.104 }])).toBe("Ran Town House (0.10 s)");
  expect(describeSteps([
    { node: "spiral", label: "Spiral", ran: "reused", seconds: 0 }, { node: "cutter", label: "Cutter block", ran: "starter", seconds: 0 },
    { node: "tube", label: "Curve to Mesh", ran: "preview", seconds: 0.031 },
  ])).toBe("Ran Curve to Mesh (0.03 s); 1 unchanged node reused");
  expect(describeSteps([{ node: "house", label: "Town House", ran: "preview", seconds: 33.2, built: true, buildSeconds: 32.1 }]))
    .toBe("Ran Town House (33 s, 32 s of it building its nodes)");
  expect(describeSteps([{ node: "low", label: "Low", ran: "ordinary", seconds: 4.2 }, { node: "a", label: "A", ran: "reused", seconds: 0 }, { node: "b", label: "B", ran: "reused", seconds: 0 }]))
    .toBe("Ran Low (4.20 s, as an ordinary step); 2 unchanged nodes reused");
  expect(describeSteps([{ node: "a", label: "A", ran: "reused", seconds: 0 }])).toBe("Nothing ran; 1 unchanged node reused");
});
