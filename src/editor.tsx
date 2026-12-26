// Derived from MMORPG r077-workflow editor, Copyright (c) 2026 Moritz Brantner, MIT.
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { createRoot } from "react-dom/client";
import type { WorkflowEditorDocument } from "@moritzbrantner/workflow-editor/core";
import {
  buildWorkflowEditorDocumentFile,
  parseWorkflowEditorDocumentFile,
} from "@moritzbrantner/workflow-editor/persistence";
import {
  WorkflowWorkbench,
  type WorkflowWorkbenchPanelState,
} from "@moritzbrantner/workflow-editor/react";
import * as catalog from "procgen:catalog";
import project from "procgen:project";
import { downloadLabels, downloadRoles, type AssetOutput } from "./asset-downloads";
import { dependents, editFamily, expandFamilies, focusBranch, mergeBranch } from "../projects/geometry/family-document.mjs";
import { PreviewPane } from "./preview-pane";
import { VariationsPanel } from "./variations-panel";

type WorkflowData = Record<string, unknown>;
type WorkflowFile = ReturnType<typeof parseWorkflowEditorDocumentFile<WorkflowData, WorkflowData>>;
type RunStatus = {
  status: "running" | "succeeded" | "failed" | "cancelled";
  events: string[];
  error?: string;
  viewer?: string;
  receipt?: string;
  offline?: string;
  assetOutputs?: AssetOutput[];
};

const { nodeKinds, nodeTemplates, upgradeDocument } = catalog;
// Optional catalog hooks: a catalog may accept node kinds beyond its templates (so a saved node whose template left the
// producer still opens) and may review a document, returning messages to show when it is opened.
const optional = catalog as {
  familyGraph?: (part: unknown) => WorkflowFile;
  knownKind?: (kind: string) => boolean;
  reviewDocument?: (document: WorkflowEditorDocument) => string[];
};
const knownKind = (kind: string | undefined) =>
  typeof kind === "string" && (optional.knownKind ? optional.knownKind(kind) : nodeKinds.some((known) => known === kind));
const reviewProjectFile = (file: WorkflowFile) => optional.reviewDocument?.(file.document) ?? [];
const maxWorkflowBytes = Number(project.maxDocumentBytes ?? 256 * 1024);
const messageFor = (error: unknown) => (error instanceof Error ? error.message : String(error));

function parseProjectFile(text: string): WorkflowFile {
  const file = parseWorkflowEditorDocumentFile<WorkflowData, WorkflowData>(text);
  const unsupported = file.document.nodes.find(
    (node) => !knownKind(node.kind),
  );
  if (unsupported) {
    throw new Error(`The ${project.catalogName} catalog does not have a node called ${unsupported.kind}.`);
  }
  return { ...file, document: upgradeDocument(file.document) };
}

function saveFile(file: WorkflowFile) {
  const blob = new Blob([JSON.stringify(file, null, 2) + "\n"], { type: "application/json" });
  download(blob, project.saveName);
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("The local bake server returned an invalid response.");
  }
  return value as Record<string, unknown>;
}

async function request(
  path: string,
  signal: AbortSignal,
  options?: RequestInit,
): Promise<Record<string, unknown>> {
  const response = await fetch(path, {
    ...options,
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
  });
  const responseData: unknown = await response.json();
  const result = record(responseData);
  if (!response.ok) {
    throw new Error(
      typeof result.error === "string"
        ? result.error
        : `The local bake server returned HTTP ${response.status}.`,
    );
  }
  return result;
}

function readAssetOutputs(value: unknown): AssetOutput[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((entry): AssetOutput[] => {
    if (!entry || typeof entry !== "object") {
      return [];
    }
    const { key } = entry;
    if (typeof key !== "string" || !/^[a-z0-9][a-z0-9._-]{0,127}$/iu.test(key)) {
      return [];
    }
    const product: AssetOutput = { key };
    for (const role of downloadRoles) {
      if (typeof entry[role] === "string") product[role] = entry[role];
    }
    return [product];
  });
}

function readStatus(value: Record<string, unknown>): RunStatus {
  const { status, events, error, viewer, receipt, offline, assetOutputs } = value;
  if (status !== "running" && status !== "succeeded" && status !== "failed" && status !== "cancelled") {
    throw new TypeError("The local bake server returned an unknown status.");
  }
  if (
    !Array.isArray(events) ||
    !events.every((entry): entry is string => typeof entry === "string")
  ) {
    throw new TypeError("The local bake server returned invalid run events.");
  }
  return {
    status,
    events,
    ...(typeof error === "string" ? { error } : {}),
    ...(typeof viewer === "string" ? { viewer } : {}),
    ...(typeof receipt === "string" ? { receipt } : {}),
    ...(typeof offline === "string" ? { offline } : {}),
    assetOutputs: readAssetOutputs(assetOutputs),
  };
}

function localRunHost(location: Location) {
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname);
  return local && location.protocol === "http:" && /^\/studio\/?$/u.test(location.pathname);
}

function localLink(path: string | undefined) {
  if (!path) {
    return undefined;
  }
  try {
    const url = new URL(path, location.origin);
    return url.origin === location.origin && url.protocol === "http:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

type FamilyLibrary = { assemblies: { id: string; name: string; instances: { id: string; definition: string }[] }[]; definitions: Record<string, { revision: number }> };

function StudioEditor({
  initial,
  linked,
  hosted,
  restoredRunId,
}: {
  initial: WorkflowFile;
  linked: FamilyLibrary | undefined;
  hosted: boolean;
  restoredRunId: string | null;
}) {
  const [file, setFile] = useState(initial);
  const [document, setDocument] = useState<WorkflowEditorDocument>(initial.document);
  const [revision, setRevision] = useState(0);
  const [palette, setPalette] = useState<WorkflowWorkbenchPanelState>(() => ({ minimized: window.innerWidth < 1160 }));
  const [message, setMessage] = useState(
    hosted ? project.hostedHint : project.offlineHint,
  );
  const [error, setError] = useState<string>();
  const [review, setReview] = useState<string[]>(() => reviewProjectFile(initial));
  const [selectedNode, setSelectedNode] = useState<{ id: string; label: string }>();
  const [outcome, setOutcome] = useState<RunStatus>();
  const [cancelPath, setCancelPath] = useState<string>();
  const [submitted, setSubmitted] = useState<WorkflowEditorDocument>();
  const [variationsBusy, setVariationsBusy] = useState(false);
  // The preview pane computes only while it is open.
  const [previewOpen, setPreviewOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestRef = useRef<AbortController>(null);
  const restoreRef = useRef<AbortController>(null);

  useEffect(() => () => requestRef.current?.abort(), []);

  useEffect(() => {
    if (!restoredRunId) {
      return;
    }
    const controller = new AbortController();
    restoreRef.current = controller;
    void request(`/api/runs/${encodeURIComponent(restoredRunId)}`, controller.signal)
      .then((response) => {
        if (controller.signal.aborted) {
          return;
        }
        const status = readStatus(response);
        if (status.status !== "succeeded") {
          throw new Error(status.error ?? "This run has no completed outputs.");
        }
        setSubmitted(initial.document);
        setOutcome(status);
        setMessage(project.restored);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setError(`Could not restore the run outputs. ${messageFor(reason)}`);
        }
      });
    return () => controller.abort();
  }, [initial.document, restoredRunId]);

  function saved() {
    return buildWorkflowEditorDocumentFile(document, {
      ...(file.documentId ? { documentId: file.documentId } : {}),
      ...(file.documentName ? { documentName: file.documentName } : {}),
      ...(file.documentVersion !== undefined ? { documentVersion: file.documentVersion } : {}),
    });
  }

  const [families, setFamilies] = useState<FamilyLibrary | undefined>(linked);
  const [trail, setTrail] = useState<string[]>([]);
  const branch = focusBranch(document, trail.at(-1));
  const assembly = families?.assemblies.find(item => item.id === file.documentId);
  const dependency = assembly?.instances.find(item => item.id === (selectedNode?.id ?? trail.at(-1)))?.definition;
  const uses = dependency && families ? dependents(families, dependency) : [];
  function navigate(path: string[]) {
    setTrail(path);
    setRevision(value => value + 1);
    setSelectedNode(undefined);
  }
  function showAssembly(source: NonNullable<typeof families>, id: string, notice: string) {
    const next = expandFamilies(source).find(part => part.id === id);
    if (!next || !optional.familyGraph) throw new Error("Missing geometry assembly");
    loadFile(parseProjectFile(JSON.stringify(optional.familyGraph(next))), notice);
    setFamilies(source);
    setLibrary([]);
  }
  function applyEdits(scope: "local" | "shared", nextId = file.documentId, saveLibrary = false) {
    if (!families || !nextId) return;
    try {
      const updated = editFamily(families, file.documentId, file.document, document, scope);
      const note = scope === "shared" ? "Updated shared settings. Local overrides stay in place." : "Kept changes in this assembly.";
      showAssembly(updated, nextId, saveLibrary ? "Saved the linked library." : nextId === file.documentId ? note : "Opened " + nextId);
      if (saveLibrary) download(new Blob([JSON.stringify(updated)], { type: "application/json" }), "families.json");
    } catch (reason) { setError(messageFor(reason)); }
  }
  const [library, setLibrary] = useState<WorkflowFile[]>([]);
  const [exchanging, setExchanging] = useState(false);
  const allowBlend = hosted && project.blend;

  function loadFile(restored: WorkflowFile, message: string) {
    restoreRef.current?.abort();
    setTrail([]);
    setFile(restored);
    setDocument(restored.document);
    setRevision((value) => value + 1);
    setReview(reviewProjectFile(restored));
    setMessage(message);
    setOutcome(undefined);
    setSelectedNode(undefined);
    setError(undefined);
  }

  async function exchange(input?: File) {
    setExchanging(true);
    setError(undefined);
    setMessage(input ? "Reading Blender file…" : "Building Blender file…");
    try {
      const response = await fetch(input ? "/api/blend/import" : "/api/blend/export", {
        method: "POST",
        headers: { "Content-Type": input ? "application/octet-stream" : "application/json" },
        body: input ?? JSON.stringify(saved()),
      });
      if (!response.ok) throw new Error((await response.json()).error);
      if (input) {
        const { files, mode } = await response.json();
        const choices = files.map((item: unknown) => parseProjectFile(JSON.stringify(item)));
        setFamilies(undefined);
        setLibrary(choices);
        loadFile(choices[0], mode === "mesh" ? "Imported evaluated geometry only. Keep the local imports folder." :
          `Opened ${choices.length} editable Blender assemblies. Save edits before switching.`);
      } else {
        download(await response.blob(), (file.documentId || "workflow") + ".blend");
        setMessage(response.headers.get("X-Blender-Mode") === "procedural" ? "Exported editable Geometry Nodes." : "Exported evaluated meshes.");
      }
    } catch (reason) {
      setError(messageFor(reason));
      setMessage("Blender exchange failed.");
    } finally {
      setExchanging(false);
    }
  }

  async function open(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!selected) return;
    if (allowBlend && /\.blend$/i.test(selected.name)) return exchange(selected);
    try {
      if (selected.size > maxWorkflowBytes) throw new RangeError(`Choose a workflow under ${maxWorkflowBytes / 1024} KiB.`);
      const text = await selected.text();
      const data = JSON.parse(text);
      if (optional.familyGraph && Array.isArray(data?.assemblies)) {
        showAssembly(data, data.assemblies[0]?.id, "Opened linked assemblies. Switching keeps edits local unless you apply them to all uses.");
        return;
      }
      loadFile(parseProjectFile(text), `Opened ${selected.name}.`);
      setFamilies(undefined);
      setLibrary([]);
    } catch (reason) {
      setError(messageFor(reason));
    }
  }

  function save() {
    try {
      saveFile(saved());
      setMessage(`Saved ${project.saveName}.`);
      setError(undefined);
    } catch (reason) {
      setError(messageFor(reason));
    }
  }

  async function bake() {
    if (!hosted || requestRef.current || variationsBusy) {
      return;
    }
    restoreRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setSubmitted(document);
    setError(undefined);
    setOutcome({ status: "running", events: [] });
    setMessage("Submitting the workflow…");
    try {
      const response = await request("/api/runs", controller.signal, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(saved()),
      });
      if (typeof response.id !== "string" || !response.id) {
        throw new TypeError("The local bake server did not return a run identifier.");
      }
      setMessage(project.building);
      const runPath = `/api/runs/${encodeURIComponent(response.id)}`;
      if (response.cancellable === true) setCancelPath(runPath);
      while (!controller.signal.aborted) {
        const status = readStatus(await request(runPath, controller.signal));
        setOutcome(status);
        if (status.status === "cancelled") {
          setMessage("Workflow cancelled.");
          break;
        }
        if (status.status === "succeeded") {
          setMessage(project.built);
          break;
        }
        if (status.status === "failed") {
          throw new Error(status.error ?? project.buildFailed);
        }
        await new Promise((resolve) => window.setTimeout(resolve, 750));
      }
    } catch (reason) {
      if (!controller.signal.aborted) {
        setOutcome((prior) => ({ status: "failed", events: prior?.events ?? [] }));
        setMessage("The workflow did not complete.");
        setError(messageFor(reason));
      }
    } finally {
      setCancelPath(undefined);
      requestRef.current = null;
    }
  }

  async function cancel() {
    const signal = requestRef.current?.signal;
    if (!cancelPath || !signal) return;
    try {
      await request(cancelPath, signal, { method: "DELETE" });
      setCancelPath(undefined);
    } catch (reason) {
      if (requestRef.current) setError(messageFor(reason));
    }
  }

  const viewer = outcome?.status === "succeeded" ? localLink(outcome.viewer) : undefined;
  const receipt = outcome?.status === "succeeded" ? localLink(outcome.receipt) : undefined;
  const offline = outcome?.status === "succeeded" ? localLink(outcome.offline) : undefined;
  const assetOutputs = outcome?.status === "succeeded" ? (outcome.assetOutputs ?? []) : [];
  const running = outcome?.status === "running";
  const nodeViewer =
    viewer && project.nodeViewerAction && selectedNode && submitted === document
      ? `${viewer}#node=${encodeURIComponent(selectedNode.id)}`
      : undefined;
  return (
    <div className="r077-shell">
      <header className="r077-header">
        <h1>{project.title}</h1>
        <div className="r077-actions">
          <input
            ref={inputRef}
            type="file"
            accept={allowBlend ? ".json,.blend" : ".json,application/json"}
            aria-label="Workflow file"
            hidden
            onChange={(event) => void open(event)}
          />
          <button type="button" disabled={exchanging || running} onClick={() => inputRef.current?.click()}>
            {allowBlend ? "Open workflow or .blend" : "Open workflow"}
          </button>
          {library.length > 1 && <select aria-label="Blender assembly" disabled={exchanging || running} value={file.documentId}
            onChange={(event) => {
              const next = library.find((entry) => entry.documentId === event.target.value);
              if (next && (document === file.document || window.confirm("Discard changes and switch assembly?"))) {
                loadFile(next, `Opened ${next.documentName}.`);
              }
            }}>
            {library.map((entry) => <option key={entry.documentId} value={entry.documentId}>{entry.documentName}</option>)}
          </select>}
          {allowBlend && <button type="button" disabled={exchanging || running || variationsBusy}
            onClick={() => void exchange()}>{project.blend}</button>}
          <button type="button" onClick={save}>
            Save workflow
          </button>
          {hosted && (
            <button
              className="r077-run"
              type="button"
              disabled={running || variationsBusy || exchanging}
              onClick={() => void bake()}
            >
              {running ? project.buildingAction : project.buildAction}
            </button>
          )}
          {running && cancelPath && <button type="button" onClick={() => void cancel()}>Cancel run</button>}
          {hosted && project.previewAction && (
            <button type="button" aria-pressed={previewOpen} onClick={() => setPreviewOpen((open) => !open)}>
              {previewOpen ? "Hide preview" : "Show preview"}
            </button>
          )}
        </div>
      </header>
      <section className="r077-status" aria-label="Build status">
        {optional.familyGraph && <nav className="r077-branches" aria-label="Assembly and dependencies">
          {families && <>
            <select aria-label="Linked assembly" disabled={running || exchanging} value={file.documentId}
              onChange={event => applyEdits("local", event.target.value)}>
              {families.assemblies.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
            <button type="button" onClick={() => applyEdits("local", file.documentId, true)}>Save library</button>
            <button type="button" disabled={running || document === file.document}
              onClick={() => applyEdits("shared")}>Apply shared edits</button>
          </>}
          {trail.length > 0 && <button type="button" onClick={() => navigate([])}>Whole assembly</button>}
          {trail.map((id, i) => <button key={id} type="button" onClick={() => navigate(trail.slice(0,i+1))}
            disabled={i === trail.length-1}>{document.nodes.find(n => n.id === id)?.label}</button>)}
          {selectedNode && !trail.includes(selectedNode.id) && <button type="button"
            onClick={() => navigate([...trail, selectedNode.id])}>Focus {selectedNode.label}</button>}
          {families && dependency && <details>
            <summary>Revision {families.definitions[dependency].revision} · {uses.length} assemblies</summary>
            {uses.map(id => <button key={id} type="button" onClick={() => applyEdits("local", id)}>{id}</button>)}
          </details>}
        </nav>}
        <p role="status">{message}</p>
        {error && <p role="alert">{error}</p>}
        {submitted && submitted !== document && (
          <p>The canvas has edits beyond the submitted workflow.</p>
        )}
        {review.length > 0 && (
          <ul className="r077-review" role="alert" aria-label="Library review">
            {review.map((entry, index) => (
              <li key={index}>{entry}</li>
            ))}
          </ul>
        )}
        {nodeViewer && selectedNode && (
          <a href={nodeViewer} target="_blank" rel="noopener" aria-label={`${project.nodeViewerAction}: ${selectedNode.label}`}>
            {project.nodeViewerAction}: {selectedNode.label}
          </a>
        )}
        {viewer && (
          <a href={viewer} target="_blank" rel="noopener">
            {project.viewerAction}
          </a>
        )}
        {offline && <a href={offline} download>{project.offlineAction}</a>}
        {receipt && (
          <a href={receipt} target="_blank" rel="noopener">
            Open run receipt
          </a>
        )}
        {assetOutputs.length > 0 && (
          <details>
            <summary>Generated assets ({assetOutputs.length})</summary>
            {assetOutputs.map(product => (
              <div key={product.key}>
                <span>{product.key} </span>
                {downloadRoles.map(role => {
                  const href = localLink(product[role]);
                  const label = downloadLabels[role];
                  const suffix = role === "archive" ? "" : ` ${label}`;
                  return href && <span key={role}><a href={href} aria-label={`Download ${product.key}${suffix}`} download>Download {label}</a>{" "}</span>;
                })}
              </div>
            ))}
          </details>
        )}
        {hosted && (
          <VariationsPanel
            document={document}
            templates={nodeTemplates}
            workflow={saved}
            busy={running || variationsBusy}
            onBusyChange={setVariationsBusy}
          />
        )}
        {outcome && outcome.events.length > 0 && (
          <details>
            <summary>Run events ({outcome.events.length})</summary>
            <ol className="r077-events">
              {outcome.events.map((event, index) => (
                <li key={index}>{event}</li>
              ))}
            </ol>
          </details>
        )}
      </section>
      <section className="r077-canvas" aria-label={project.graphLabel} data-preview={previewOpen ? "open" : undefined}>
        <WorkflowWorkbench
          key={revision}
          document={branch}
          nodeTemplates={nodeTemplates}
          renderNodeTemplate={template => (
            <span className="r077-template" title={template.description || template.label}>
              <span className="sr-only">Add </span>
              <span>{template.label}</span>
              {template.description ? <small aria-hidden="true">{template.description}</small> : null}
            </span>
          )}
          onDocumentChange={next => {
            try {
              if (trail.some(id => branch.nodes.some(n => n.id === id) && !next.nodes.some(n => n.id === id)))
                throw new Error("Return to the parent before deleting this branch.");
              setDocument(mergeBranch(document, branch, next));
              setError(undefined);
            } catch (reason) { setError(messageFor(reason)); }
          }}
          onSelectionChange={(selection) =>
            setSelectedNode(selection?.type === "node" ? { id: selection.id, label: selection.node.label } : undefined)
          }
          overlayBehavior={{ palette: { controlledState: palette, onStateChange: setPalette } }}
          showGraphStats={false}
          showShortcutHint={false}
        />
        {previewOpen && (
          <PreviewPane document={document} selected={selectedNode} workflow={saved} onClose={() => setPreviewOpen(false)} />
        )}
      </section>
    </div>
  );
}

const element = document.getElementById("workflow-root");
if (!element) {
  throw new Error("Missing workflow editor container.");
}
const root = createRoot(element);
try {
  const embedded = document.getElementById("workflow-data")?.textContent;
  if (!embedded) {
    throw new Error("Missing embedded workflow.");
  }
  const hosted = localRunHost(location);
  const requestedRun = new URLSearchParams(location.search).get("run");
  const restoredRunId =
    hosted && requestedRun && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu.test(requestedRun)
      ? requestedRun
      : null;
  const data = optional.familyGraph && JSON.parse(embedded);
  const linked = Array.isArray(data?.assemblies) ? data : undefined;
  const initial = linked && optional.familyGraph
    ? JSON.stringify(optional.familyGraph(expandFamilies(linked)[0]))
    : embedded;
  root.render(
    <StudioEditor initial={parseProjectFile(initial)} linked={linked} hosted={hosted} restoredRunId={restoredRunId} />,
  );
} catch (error) {
  root.render(
    <p className="r077-fatal" role="alert">
      {messageFor(error)}
    </p>,
  );
}
