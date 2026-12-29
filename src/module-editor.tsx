import { useMemo, useState, type MouseEvent } from "react";
import type { WorkflowDocument, WorkflowNode } from "./project.ts";
import { messageOf } from "./project.ts";
import {
  adoptCompositions, asTemplate, expandModules, expose, isModule, localCopy, makeModule, moduleOf, replaceShared, townHouse, wrapBranch,
  type ModuleDefinition, type ModuleNode, type NodeTemplate,
} from "../projects/geometry/modules.ts";

const storage = "studio:geometry:modules:1";
const newKind = () => "geometry.workflow." + crypto.randomUUID();
/** One opened module: the node, whether its definition is edited for every use, and the kind a local copy gets. */
type Step = { id: string; shared: boolean; kind: string };
type Level = Step & { node: ModuleNode; definition: ModuleDefinition; parent: WorkflowDocument };
type Mode = "unpack" | "wrap" | "clone" | "local" | "save";

const legacy = (node: WorkflowNode | undefined) => node?.kind === "geometry-nodes.group.town-house";
const swap = (doc: WorkflowDocument, replacement: WorkflowNode): WorkflowDocument => ({ ...doc, nodes: doc.nodes.map(n => n.id === replacement.id ? replacement : n) });

function readShelf(): ModuleNode[] {
  try {
    const nodes: ModuleNode[] = JSON.parse(localStorage.getItem(storage) ?? "[]");
    expandModules({ nodes, edges: [] });
    return nodes;
  } catch { return []; }
}

function updateBindings(definition: ModuleDefinition, graph: WorkflowDocument): ModuleDefinition {
  // A direct edit of a derived dimension gives that part an independent value.
  const bindings = definition.bindings.filter(b => {
    const next = graph.nodes.find(n => n.id === b.nodeId);
    if (!next) return false;
    const before = definition.graph.nodes.find(n => n.id === b.nodeId);
    return definition.bindings.find(item => item.key === b.key) === b || next.data?.[b.portId] === before?.data?.[b.portId];
  });
  return { ...definition, graph, bindings };
}

export function useModuleEditor({ document, setDocument, houseParts, templates, navigate, setError }: {
  document: WorkflowDocument;
  setDocument: (document: WorkflowDocument) => void;
  /** The producer's house as a graph. A catalog without it has no modules. */
  houseParts: (() => WorkflowDocument) | undefined;
  templates: readonly NodeTemplate[];
  navigate: (trail: string[]) => void;
  setError: (message: string | undefined) => void;
}) {
  const [path, setPath] = useState<Step[]>([]);
  const [shelf, setShelf] = useState<ModuleNode[]>(() => houseParts ? readShelf() : []);
  const house = useMemo(() => {
    if (!houseParts || !templates.some(template => template.kind === "geometry-nodes.group.town-house")) return null;
    try { return houseParts(); } catch { return null; } // Older producers may lack the part groups.
  }, [houseParts, templates]);
  const resolve = (node: WorkflowNode) => legacy(node) && house ? townHouse(node, house) : node;
  const canOpen = (node: WorkflowNode | undefined) => isModule(node) || (house !== null && legacy(node));
  /** The module behind a node that `canOpen` accepts. */
  const opened = (node: WorkflowNode): ModuleNode => {
    const module = resolve(node);
    if (!isModule(module)) throw new Error(node.label + " has no parts to open.");
    return module;
  };
  const { levels, scope, preview } = useMemo(() => {
    const levels: Level[] = [];
    let scope = document;
    for (const entry of path) {
      const found = scope.nodes.find(n => n.id === entry.id);
      if (!found) throw new Error("Missing workflow part " + entry.id);
      const node = opened(found);
      const instance = entry.shared ? node : localCopy(node);
      const definition = moduleOf(instance);
      levels.push({ ...entry, node, definition, parent: scope });
      scope = definition.graph;
    }
    let parent = scope;
    for (const frame of levels.slice().reverse()) {
      parent = swap(frame.parent, makeModule(frame.node, { ...frame.definition, graph: parent }, frame.kind, frame.node.data));
    }
    const preview = levels.length ? expandModules(parent, path.map(item => item.id)) : null;
    return { levels, scope, preview };
  }, [path, document, house]);
  const level = levels.at(-1);
  const palette = useMemo(() => {
    if (!houseParts) return templates;
    const items = new Map(shelf.map((item): [string, ModuleNode] => [item.kind, item]));
    for (const node of scope.nodes) if (isModule(node)) items.set(node.kind, node);
    return [...templates, ...[...items.values()].map(item => asTemplate(item, templates))];
  }, [scope, shelf, templates, houseParts]);

  function store(items: ModuleNode[]) {
    localStorage.setItem(storage, JSON.stringify(items));
    setShelf(items);
  }
  function move(next: Step[]) {
    setPath(next);
    navigate([]);
  }
  function guarded(action: () => void) {
    try { action(); setError(undefined); }
    catch (error) { setError(messageOf(error)); }
  }
  function enter(node: WorkflowNode, shared = false) {
    move([...path, { id: node.id, shared, kind: shared ? opened(node).kind : newKind() }]);
  }

  // Local edits copy the path to the root. Shared edits replace every reference
  // in this file and the matching saved template, preserving instance values.
  function change(graph: WorkflowDocument, edited?: ModuleDefinition, savedTemplate?: ModuleNode) {
    // A newly placed house starts as an editable graph. Leave old files on the
    // producer's single-group path until their first internal edit.
    if (houseParts) graph = adoptCompositions(graph);
    let next = graph;
    if (house && graph.nodes.some(legacy)) {
      const existing = new Set(scope.nodes.map(n => n.id));
      next = { ...graph, nodes: graph.nodes.map(n => {
        if (!legacy(n) || existing.has(n.id)) return n;
        // A pasted legacy instance may already have wires on secondary inputs.
        const wired = graph.edges.some(edge => edge.targetNodeId === n.id);
        return townHouse(n, house, { compact: !wired });
      }) };
    }
    const shared = new Map<string, ModuleDefinition>();
    for (const frame of levels.slice().reverse()) {
      const definition = edited ?? updateBindings(frame.definition, next);
      edited = undefined;
      if (frame.shared) {
        shared.set(frame.node.kind, definition);
        const original = frame.parent.nodes.map(n => legacy(n) && frame.node.kind === "geometry.workflow.town-house" ? resolve(n) : n);
        next = replaceShared({ ...frame.parent, nodes: original }, frame.node.kind, definition);
      } else {
        next = swap(frame.parent, makeModule(frame.node, definition, frame.kind));
      }
    }
    let updated: WorkflowDocument = { nodes: savedTemplate ? [...shelf, savedTemplate] : shelf, edges: [] };
    for (const [kind, definition] of shared) {
      next = replaceShared(next, kind, definition);
      updated = replaceShared(updated, kind, definition);
    }
    if (houseParts) expandModules(next);
    if (savedTemplate || (shared.size && shelf.length)) store(updated.nodes.filter(isModule));
    setDocument(next);
  }
  function action(node: WorkflowNode, mode: Mode, name?: string) {
    guarded(() => {
      if (mode === "unpack") {
        change(expandModules(scope, [], node.id).document);
      } else if (mode === "wrap") {
        const wrapped = wrapBranch(scope, node.id, name || node.label);
        const instance = wrapped.nodes.find(n => n.id === node.id);
        if (!isModule(instance)) throw new Error("Missing workflow part " + node.id);
        let inner = moduleOf(instance);
        if (!level) change(wrapped);
        else {
          // Carry the parent's published inputs through another level of nesting.
          const bindings = level.definition.bindings.map(binding => {
            if (!inner.graph.nodes.some(n => n.id === binding.nodeId)) return binding;
            inner = expose(inner, binding.nodeId, binding.portId, true);
            const port = inner.bindings.find(b => b.nodeId === binding.nodeId && b.portId === binding.portId);
            return { ...binding, nodeId: node.id, portId: port?.key ?? binding.portId };
          });
          const graph = swap(wrapped, makeModule(instance, inner, instance.kind));
          change(graph, { ...level.definition, graph, bindings });
        }
      } else {
        const copy = localCopy(opened(node));
        if (mode === "clone") {
          let x = node.x + 340;
          while (scope.nodes.some(n => Math.abs(n.x - x) < 310 && Math.abs(n.y - node.y) < 380)) x += 340;
          change({ ...scope, nodes: [...scope.nodes, { ...copy, id: crypto.randomUUID(), label: node.label + " copy", x }] });
        } else if (mode === "local") {
          change(swap(scope, copy));
        } else if (mode === "save") {
          if (!name) throw new Error("Name the reusable workflow.");
          const template = { ...copy, id: copy.kind, label: name };
          const result = swap(scope, { ...template, id: node.id });
          change(result, undefined, template);
        }
      }
      navigate([]);
    });
  }
  function doubleClick(event: MouseEvent<HTMLElement>) {
    if (!houseParts || !(event.target instanceof Element) || event.target.closest("input,textarea,select,[contenteditable=true]")) return;
    const target = event.target.closest<HTMLElement>('[data-slot="workflow-builder-node"]');
    const node = target && scope.nodes.find(n => n.id === target.dataset.nodeId);
    if (!node || !canOpen(node)) return;
    event.preventDefault();
    event.stopPropagation();
    enter(node);
  }
  function controls(node: WorkflowNode | undefined) {
    if (!houseParts || !node) return null;
    const wrapper = canOpen(node);
    return <>
      {wrapper && <button type="button" onClick={() => enter(node)}>Open parts</button>}
      {level && <button type="button" popoverTarget="module-params">Parameters</button>}
      <button type="button" popoverTarget="module-tools">Workflow node</button>
    </>;
  }
  function menus(node: WorkflowNode | undefined) {
    if (!houseParts || !node) return null;
    const wrapper = canOpen(node);
    return <>
      <section id="module-tools" className="module-menu" popover="auto" aria-label="Workflow node tools">
        <strong>{node.label}</strong>
        {wrapper && <>
          <button type="button" onClick={() => enter(node, true)}>Edit shared definition</button>
          <button type="button" onClick={() => action(node, "local")}>Make local</button>
          <button type="button" onClick={() => action(node, "clone")}>Clone workflow</button>
          {isModule(node) && <button type="button" onClick={() => action(node, "unpack")}>Unpack workflow</button>}
        </>}
        <button type="button" onClick={() => action(node, "wrap")}>Group upstream as workflow</button>
        {wrapper && <form key={node.id} onSubmit={event => {
          event.preventDefault();
          action(node, "save", String(new FormData(event.currentTarget).get("title")).trim());
        }}>
          <input required name="title" aria-label="Reusable workflow name" defaultValue={node.label} maxLength={70} />
          <button type="submit">Save as reusable node</button>
        </form>}
      </section>
      {level && <section id="module-params" className="module-menu" popover="auto" aria-label="Expose parameters">
        {!level.definition.outlets && (node.outputs?.length ?? 0) > 0 && (
          <button type="button" disabled={level.definition.root === node.id}
            onClick={() => guarded(() => change(scope, { ...level.definition, root: node.id }))}>
            {level.definition.root === node.id ? "Current output" : "Use as output"}
          </button>
        )}
        <strong>Expose on {level.node.label}</strong>
        {node.inputs?.map(port => {
          const binding = level.definition.bindings.find(b => b.nodeId === node.id && b.portId === port.id);
          const wired = scope.edges.some(e => e.targetNodeId === node.id && e.targetPortId === port.id);
          return <label key={port.id}>
            <input type="checkbox" checked={Boolean(binding)} disabled={wired}
              onChange={event => guarded(() => change(scope, expose(level.definition, node.id, port.id, event.target.checked)))} />
            {port.label}{wired ? " · wired" : binding?.factor ? " · scaled" : ""}
          </label>;
        })}
        {!node.inputs?.length && <span>No inputs</span>}
      </section>}
    </>;
  }
  const parts = scope.nodes.filter(canOpen);
  const picker = parts.length > 0 && <button type="button" popoverTarget="module-parts">Parts · {parts.length}</button>;
  const partList = parts.length > 0 && <section id="module-parts" className="module-menu" popover="auto" aria-label="Open a part">
      <strong>Open a part</strong>
      {parts.map(node => <button key={node.id} type="button" title={node.id} onClick={event => {
        event.currentTarget.parentElement?.hidePopover();
        enter(node);
      }}>{node.label}<small>{moduleOf(opened(node)).graph.nodes.length} nodes</small></button>)}
    </section>;
  const breadcrumbs = level && <>
    <button type="button" className="r077-crumb" aria-label="Root" onClick={() => move([])}>Root</button>
    {levels.map(({ node }, i) => <button key={i} type="button" className="r077-crumb"
      disabled={i === levels.length - 1} onClick={() => move(path.slice(0, i + 1))}>{node.label}</button>)}
    <span>{level.shared ? "Shared" : "Local"}</span>
  </>;
  return { scope, palette, preview, picker, partList, controls, menus, change, doubleClick, breadcrumbs,
    reset: () => setPath([]), path: path.map(item => item.id) };
}
