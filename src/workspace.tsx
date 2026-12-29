import { useCallback, useEffect, useMemo, useState } from "react";
import {
  type WorkflowWorkbenchController,
  type WorkflowWorkbenchPanelState,
  WorkflowWorkbenchInspector,
  WorkflowWorkbenchToolbar,
} from "@moritzbrantner/workflow-editor/react";

import type { WorkflowEditorDocument } from "@moritzbrantner/workflow-editor/core";
import { previewSignature, seconds } from "./preview-logic";
import type { NodePicture } from "./preview-pane";

export type View = "graph" | "split" | "preview";
type Dock = "palette" | "inspector";
type Preferences = {
  palette: WorkflowWorkbenchPanelState;
  inspector: WorkflowWorkbenchPanelState;
  favorites: string[];
  pinned: Dock[];
};

// Workspace preferences are local to a project. No editor state enters saved workflows.
function restore(key: string): Preferences {
  const defaults: Preferences = {
    palette: { minimized: window.innerWidth < 1160 }, inspector: {}, favorites: [], pinned: ["palette", "inspector"],
  };
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "{}");
    if (Array.isArray(saved.favorites)) defaults.favorites = saved.favorites.filter((id: unknown) => typeof id === "string");
    if (Array.isArray(saved.pinned)) defaults.pinned = defaults.pinned.filter(dock => saved.pinned.includes(dock));
    for (const dock of defaults.pinned) {
      const panel = saved[dock];
      if (typeof panel?.minimized === "boolean") defaults[dock].minimized = panel.minimized;
      if (Number.isFinite(panel?.size) && panel.size > 0) defaults[dock].size = Math.min(800, panel.size);
    }
  } catch { /* Storage can be disabled for local files. */ }
  return defaults;
}

export function useWorkspace(project: string, linkedStudio: boolean) {
  const key = "studio:workspace:" + project;
  const [prefs, setPrefs] = useState(() => restore(key));
  const [focus, setFocus] = useState(false);
  const [width, setWidth] = useState(() => window.innerWidth);
  const compact = width < (linkedStudio ? 1660 : 1160);
  useEffect(() => {
    const update = () => setWidth(window.innerWidth);
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  const [view, setView] = useState<View>("graph");
  useEffect(() => {
    const timer = setTimeout(() => {
      try { localStorage.setItem(key, JSON.stringify(prefs)); } catch { /* File-only session. */ }
    }, 100);
    return () => clearTimeout(timer);
  }, [prefs, key]);
  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.isComposing) return;
      if (document.querySelector('[role=dialog], [role=menu]')) return;
      const overlay = document.querySelector<HTMLElement>('.r077-shell :popover-open');
      if (overlay) {
        if (event.key === "Escape") {
          event.stopPropagation();
          event.preventDefault();
          overlay.hidePopover();
        }
        return;
      }
      if (event.key === "Escape" && focus) {
        event.stopPropagation();
        setFocus(false);
      }
      if (event.shiftKey && event.code === "Space" && !event.altKey && !event.ctrlKey && !event.metaKey &&
          !(event.target instanceof Element && event.target.closest("input,textarea,select,button,[contenteditable=true],[role=textbox]"))) {
        event.preventDefault();
        setFocus(value => !value);
      }
    }
    window.addEventListener("keydown", keyboard, true);
    return () => window.removeEventListener("keydown", keyboard, true);
  }, [focus]);

  const panel = (dock: Dock) => ({
    controlledState: prefs[dock],
    onStateChange: (state: WorkflowWorkbenchPanelState) => setPrefs(old => ({ ...old, [dock]: state })),
  });
  const panels = { palette: panel("palette"), inspector: panel("inspector") };
  function toggle<K extends "pinned" | "favorites">(key: K, id: Preferences[K][number]) {
    setPrefs(old => {
      const list: string[] = old[key];
      return { ...old, [key]: list.includes(id) ? list.filter(value => value !== id) : [...list, id] };
    });
  }
  const settings = (
    <section id="workspace-settings" popover="auto" aria-label="Workspace settings">
      <strong>Remember panel sizes and visibility</strong>
      {(["palette", "inspector"] as const).map(dock => (
        <label key={dock}>
          <input type="checkbox" checked={prefs.pinned.includes(dock)} onChange={() => toggle("pinned", dock)} />
          {dock === "palette" ? "Node palette" : "Inspector"}
        </label>
      ))}
      <button type="button" onClick={event => { event.currentTarget.parentElement?.hidePopover(); setFocus(true); }}>Focus canvas　⇧ Space</button>
    </section>
  );
  return { compact, view, setView, focus, setFocus, panels, settings, favorites: prefs.favorites, toggle };
}

export function StudioCommands({ controller, workspace }: {
  controller: WorkflowWorkbenchController;
  workspace: ReturnType<typeof useWorkspace>;
}) {
  const { favorites, toggle } = workspace;
  const items = controller.palette.items;
  const selected = items.find(item => item.kind === controller.selectedNode?.kind);
  return (
    <div className="r077-commands">
      <WorkflowWorkbenchToolbar controller={controller} overflow="scroll" />
      <button type="button" popoverTarget="favorites" aria-label="Favorite nodes" title="Favorite nodes">★</button>
      <section id="favorites" popover="auto" aria-label="Favorite nodes">
        {selected && <button type="button" onClick={() => toggle("favorites", selected.id)}>
          {favorites.includes(selected.id) ? "Unstar" : "Star"} {selected.label}
        </button>}
        {!selected && !favorites.length && <p>Select a node to star its template.</p>}
        {items.filter(item => favorites.includes(item.id)).map(item => (
          <button type="button" key={item.id} disabled={controller.readOnly || !controller.palette.registry.getEntry(item)?.valid}
            onClick={event => {
              event.currentTarget.parentElement?.hidePopover();
              controller.actions.addTemplateNode(item);
            }}>Add {item.label}</button>
        ))}
      </section>
    </div>
  );
}

export function PreviewSettings({ controller }: { controller: WorkflowWorkbenchController }) {
  return (
    <aside className="r077-preview-settings" aria-label="Preview parameters">
      <WorkflowWorkbenchInspector controller={controller} />
    </aside>
  );
}

export function pictureLabel({ step, triangles }: NodePicture) {
  const cost = step?.ran === "reused" ? "cached" : step ? seconds(step.seconds) : "";
  return [triangles ? triangles.toLocaleString("en-US") + " tris" : "", cost].filter(Boolean).join(" · ");
}

// Keep only previews of unchanged inputs. In particular, dragging a node keeps the picture.
export function usePictures(document: WorkflowEditorDocument) {
  const [pictures, setPictures] = useState<NodePicture[]>([]);
  const record = useCallback((picture: NodePicture) => {
    setPictures(prior => [picture, ...prior.filter(item => item.id !== picture.id)].slice(0, 12));
  }, []);
  const current = useMemo(() => new Map(pictures.filter(picture =>
    previewSignature(document, picture.id) === picture.signature).map(item => [item.id, item])), [document, pictures]);
  return { current, record, clear: () => setPictures([]) };
}

type Assembly = { id: string; name: string; instances: { definition: string }[] };
type Definition = { label?: string; group: string };

/** Look up a reusable part by the thing it makes or by a group inside it. */
export function AssemblyBrowser({ assemblies, definitions, current, onChoose }: {
  assemblies: Assembly[];
  definitions: Record<string, Definition>;
  current: string | undefined;
  onChoose: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const index = useMemo(() => assemblies.map(assembly => {
    const names = new Set([assembly.name, assembly.id]);
    for (const { definition } of assembly.instances) {
      const part = definitions[definition];
      if (!part) continue;
      names.add(part.group);
      if (part.label) names.add(part.label);
    }
    return { assembly, text: [...names].join(" ").toLowerCase() };
  }), [assemblies, definitions]);
  const matches = index.filter(row => row.text.includes(query.trim().toLowerCase()));
  return (
    <section id="assembly-browser" aria-label="Assembly browser" popover="auto"
      onToggle={event => {
        if (event.currentTarget.matches(":popover-open")) event.currentTarget.querySelector("input")?.focus();
      }}>
      <input type="search" aria-label="Search assemblies and parts" placeholder="Search assemblies and parts"
        value={query} onChange={event => setQuery(event.target.value)} />
      <span>{matches.length} of {assemblies.length}</span>
      <div>
        {matches.map(({ assembly }) => (
          <button type="button" key={assembly.id} aria-current={current === assembly.id}
            onClick={event => {
              event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();
              if (assembly.id !== current) onChoose(assembly.id);
            }}>
            {assembly.name}<small>{assembly.instances.length} nodes</small>
          </button>
        ))}
      </div>
    </section>
  );
}
