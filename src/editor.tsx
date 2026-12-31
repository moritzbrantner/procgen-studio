// Derived from MMORPG r077-workflow editor, Copyright (c) 2026 Moritz Brantner, MIT.
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { createRoot } from "react-dom/client";
import type { WorkflowEditorDocument } from "@moritzbrantner/workflow-editor/core";
import {
  buildWorkflowEditorDocumentFile,
  parseWorkflowEditorDocumentFile,
} from "@moritzbrantner/workflow-editor/persistence";
import { WorkflowWorkbench } from "@moritzbrantner/workflow-editor/react";
import * as catalog from "procgen:catalog";
import project from "procgen:project";
import { downloadLabels, downloadRoles, type AssetOutput } from "./asset-downloads";
import { dependents, editFamily, expandFamilies, focusBranch, mergeBranch, type FamilyLibrary } from "../projects/geometry/family-document.ts";
import { AssemblyBrowser, useWorkspace, PreviewSettings, StudioCommands, usePictures, pictureLabel } from "./workspace";
import { categoryColour, nodeFields, type Finish } from "./node-fields";
import { useModuleEditor } from "./module-editor";
import { layoutWorkflowEditorDocument } from "@moritzbrantner/workflow-editor/layout";
import { adoptCompositions, expandModules, modularStock } from "../projects/geometry/modules.ts";
import { runInPage } from "./page-run.ts";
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
  /** The name to save a link's file under, where its address does not end in it. */
  fileNames?: Record<string, string>;
};

const { nodeKinds, nodeTemplates, upgradeDocument } = catalog;
// Optional catalog hooks: a catalog may accept node kinds beyond its templates (so a saved node whose template left the
// producer still opens) and may review a document, returning messages to show when it is opened.
const optional = catalog as {
  stockFinishes?: Finish[];
  houseParts?: () => WorkflowEditorDocument;
  familyGraph?: (part: unknown) => WorkflowFile;
  knownKind?: (kind: string) => boolean;
  reviewDocument?: (document: WorkflowEditorDocument) => string[];
};
const fields = nodeFields(optional.stockFinishes ?? []);
const categories = new Map<string,string>(nodeTemplates.map(template => [template.kind, categoryColour(template.category ?? template.kind)]));
const knownKind = (kind: string | undefined) =>
  typeof kind === "string" && (optional.knownKind ? optional.knownKind(kind) : nodeKinds.some((known) => known === kind));
const reviewProjectFile = (file: WorkflowFile) => optional.reviewDocument?.(file.document) ?? [];
const maxWorkflowBytes = Number(project.maxDocumentBytes ?? 256 * 1024);
const messageFor = (error: unknown) => (error instanceof Error ? error.message : String(error));
/** The worker that runs the project's graphs in this page, on a page that has one. */
const pageWorker = project.runInPage ? new URL(project.runInPage, location.href) : undefined;

function parseProjectFile(text: string): WorkflowFile {
  const file = parseWorkflowEditorDocumentFile<WorkflowData, WorkflowData>(text);
  const loaded = optional.familyGraph ? adoptCompositions(file.document) : file.document;
  const unsupported = loaded.nodes.find(
    (node) => !knownKind(node.kind),
  );
  if (unsupported) {
    throw new Error(`The ${project.catalogName} catalog does not have a node called ${unsupported.kind}.`);
  }
  const document = upgradeDocument(loaded);
  if (!optional.familyGraph) return { ...file, document };
  expandModules(document);
  return { ...file, document: modularStock(document, layoutWorkflowEditorDocument) };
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
    // A run in the page has its files at blob: addresses, which carry the page's origin.
    return url.origin === location.origin && ["http:", "blob:"].includes(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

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
  const [families, setFamilies] = useState<FamilyLibrary | undefined>(linked);
  const workspace = useWorkspace(project.title, hosted && Boolean(families));

  const [message, setMessage] = useState(
    hosted || pageWorker ? project.hostedHint : project.offlineHint,
  );
  const [error, setError] = useState<string>();
  const [review, setReview] = useState<string[]>(() => reviewProjectFile(initial));
  const [selectedNode, setSelectedNode] = useState<{ id: string; label: string }>();
  const [outcome, setOutcome] = useState<RunStatus>();
  const [cancelRun, setCancelRun] = useState<() => Promise<unknown>>();
  const canRun = hosted || pageWorker !== undefined;
  const [submitted, setSubmitted] = useState<WorkflowEditorDocument>();
  const [variationsBusy, setVariationsBusy] = useState(false);
  // The preview pane computes only while it is open.
  const { view, setView, focus } = workspace;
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

  const [trail, setTrail] = useState<string[]>([]);
  const modules = useModuleEditor({ document, setDocument, houseParts: optional.houseParts, templates: nodeTemplates, navigate, setError });
  const branch = focusBranch(modules.scope, trail.at(-1));
  const previewDocument = modules.preview?.document ?? document;
  const previewId = (id: string) => modules.preview?.ids.get(id) ?? id;
  const pictures = usePictures(previewDocument);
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
      const updated = editFamily(families, file.documentId, expandModules(file.document).document, expandModules(document).document, scope);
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
    pictures.clear();
    modules.reset();
    setView("graph");
    setTrail([]);
    setFile(restored);
    setDocument(restored.document);
    setRevision((value) => value + 1);
    setReview(reviewProjectFile(restored));
    setMessage(message);
    setOutcome(undefined);
    setSubmitted(undefined);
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

  /** Has the local server run the graph and follows it until it ends. */
  async function runOnServer(text: string, signal: AbortSignal): Promise<RunStatus> {
    const response = await request("/api/runs", signal, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: text,
    });
    if (typeof response.id !== "string" || !response.id) {
      throw new TypeError("The local bake server did not return a run identifier.");
    }
    setMessage(project.building);
    const runPath = `/api/runs/${encodeURIComponent(response.id)}`;
    if (response.cancellable === true) setCancelRun(() => () => request(runPath, signal, { method: "DELETE" }));
    for (;;) {
      const status = readStatus(await request(runPath, signal));
      if (status.status !== "running") return status;
      setOutcome(status);
      await new Promise((resolve) => window.setTimeout(resolve, 750));
      signal.throwIfAborted();
    }
  }

  async function runHere(worker: URL, text: string, signal: AbortSignal): Promise<RunStatus> {
    const cancelled = new AbortController();
    const events: string[] = [];
    setMessage(project.building);
    setCancelRun(() => async () => cancelled.abort());
    try {
      const result = await runInPage(worker, text, (event) => {
        events.push(event);
        setOutcome({ status: "running", events: [...events] });
      }, AbortSignal.any([signal, cancelled.signal]));
      return { status: "succeeded", events, ...result };
    } catch (reason) {
      if (cancelled.signal.aborted) return { status: "cancelled", events };
      throw reason;
    }
  }

  async function bake() {
    if (!canRun || requestRef.current || variationsBusy) {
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
      const text = JSON.stringify(saved());
      const status = await (pageWorker && !hosted ? runHere(pageWorker, text, controller.signal) : runOnServer(text, controller.signal));
      setOutcome(status);
      if (status.status === "failed") throw new Error(status.error ?? project.buildFailed);
      setMessage(status.status === "cancelled" ? "Workflow cancelled." : project.built);
    } catch (reason) {
      if (!controller.signal.aborted) {
        setOutcome((prior) => ({ status: "failed", events: prior?.events ?? [] }));
        setMessage("The workflow did not complete.");
        setError(messageFor(reason));
      }
    } finally {
      setCancelRun(undefined);
      requestRef.current = null;
    }
  }

  async function cancel() {
    if (!cancelRun || !requestRef.current) return;
    try {
      await cancelRun();
      setCancelRun(undefined);
    } catch (reason) {
      if (requestRef.current) setError(messageFor(reason));
    }
  }

  const details = useRef<HTMLElement>(null);
  const attention = error || review.length > 0;
  // Surface errors and new results once. Subsequent graph edits should not reopen a dismissed panel.
  useEffect(() => {
    if (error || review.length || (outcome && outcome.status !== "running")) details.current?.showPopover();
    else details.current?.hidePopover();
  }, [error, review, outcome?.status]);

  const viewer = outcome?.status === "succeeded" ? localLink(outcome.viewer) : undefined;
  const receipt = outcome?.status === "succeeded" ? localLink(outcome.receipt) : undefined;
  const offline = outcome?.status === "succeeded" ? localLink(outcome.offline) : undefined;
  const assetOutputs = outcome?.status === "succeeded" ? (outcome.assetOutputs ?? []) : [];
  const running = outcome?.status === "running";
  const nodeViewer =
    viewer && project.nodeViewerAction && selectedNode && submitted === document
      ? `${viewer}#node=${encodeURIComponent(previewId(selectedNode.id))}`
      : undefined;
  return (
    <div className="r077-shell" data-focus={focus || undefined}>
      {focus && <button className="r077-leave" type="button" onClick={() => workspace.setFocus(false)}>Exit focus · Esc</button>}
      {workspace.settings}
      {modules.partList}
      {modules.menus(branch.nodes.find(node => node.id === selectedNode?.id))}
      {families && <AssemblyBrowser assemblies={families.assemblies} definitions={families.definitions}
        current={file.documentId} onChoose={id => applyEdits("local", id)} />}
      <header className="r077-header">
        <h1>{project.title}</h1>
        <nav className="r077-branches" aria-label="Workflow">
          {families && <select aria-label="Linked assembly" disabled={running || exchanging} value={file.documentId}
              onChange={event => applyEdits("local", event.target.value)}>
              {families.assemblies.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>}
        </nav>
        {workspace.compact && <button className="r077-action-toggle" type="button" popoverTarget="workflow-actions">
          {attention ? "Review" : running ? "Running…" : "Workflow ▾"}
        </button>}
        <div className="r077-actions" id="workflow-actions" popover={workspace.compact ? "auto" : undefined}
          onClick={event => {
            if (workspace.compact && event.target instanceof HTMLButtonElement) event.currentTarget.hidePopover();
          }}>
          {modules.breadcrumbs}
          {modules.picker}
          {trail.length > 0 && <button className="r077-crumb" type="button" onClick={() => navigate([])}>Whole assembly</button>}
          {trail.map((id, i) => <button className="r077-crumb" key={id} type="button" onClick={() => navigate(trail.slice(0,i+1))}
            disabled={i === trail.length-1}>{modules.scope.nodes.find(n => n.id === id)?.label}</button>)}
          {families && <>
            <button type="button" disabled={running || exchanging} popoverTarget="assembly-browser">Browse</button>
            <button type="button" onClick={() => applyEdits("local", file.documentId, true)}>Save library</button>
            <button type="button" disabled={running || document === file.document}
              onClick={() => applyEdits("shared")}>Apply shared edits</button>
          </>}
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
          {canRun && (
            <button
              className="r077-run"
              type="button"
              disabled={running || variationsBusy || exchanging}
              onClick={() => void bake()}
            >
              {running ? project.buildingAction : project.buildAction}
            </button>
          )}
          {running && cancelRun && <button type="button" onClick={() => void cancel()}>Cancel run</button>}
          {hosted && project.previewAction && (
            <div className="r077-views" role="group" aria-label="Workspace view">
              {(["graph", "split", "preview"] as const).map(mode => (
                <button key={mode} type="button" disabled={mode === "preview" && view === "graph" && !selectedNode}
                  aria-pressed={view === mode} onClick={() => setView(mode)}>
                  {mode === "graph" ? "Graph" : mode === "split" ? "Split" : "Preview"}
                </button>
              ))}
            </div>
          )}
          <button type="button" popoverTarget="workspace-settings" aria-label="Workspace" title="Workspace and focus">Layout</button>
          <span className="sr-only" aria-live="polite">{message}</span>
          <button type="button" popoverTarget="run-details" title={message} className={attention ? "needs-review" : undefined}>
            {attention ? "Review" : running ? "Progress" : outcome ? "Results" : canRun ? "Run details" : "Details"}
          </button>
        </div>
      </header>
      <section ref={details} id="run-details" popover="auto" className="r077-status" aria-label="Build status">
        <button type="button" className="r077-dismiss" popoverTarget="run-details" popoverTargetAction="hide">Close</button>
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
                  return href && <span key={role}><a href={href} aria-label={`Download ${product.key}${suffix}`} download={outcome?.fileNames?.[href] ?? ""}>Download {label}</a>{" "}</span>;
                })}
              </div>
            ))}
          </details>
        )}
        {hosted && (
          <VariationsPanel
            document={document}
            templates={modules.palette}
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
      {families && dependency && (
        <nav id="definition-uses" popover="auto" aria-label="Uses of this definition">
          {uses.map(id => <button key={id} type="button" onClick={event => {
            event.currentTarget.parentElement?.hidePopover();
            applyEdits("local", id);
          }}>{id}</button>)}
        </nav>
      )}
      <section className="r077-canvas" onDoubleClickCapture={modules.doubleClick} aria-label={project.graphLabel} data-overview={branch.nodes.length > 4} data-view={focus ? "graph" : view}>
        <style>{branch.nodes.map(node => {
          const colour = node.kind && categories.get(node.kind);
          if (!colour) return "";
          const target = '[data-slot="workflow-builder-node"][data-node-id="' + CSS.escape(node.id) + '"]';
          return target + ' [data-slot="workflow-node-header"] { box-shadow: inset 4px 0 ' + colour + '; }';
        }).join("\n")}</style>
        <WorkflowWorkbench
          inspectorFieldRenderers={fields}
          key={revision}
          document={branch}
          execution={pictures.current.size ? {
            runId: "· Node preview",
            nodes: Object.fromEntries([...pictures.current].map(([id, picture]) => [id, {
              state: "succeeded", outputSummary: pictureLabel(picture),
              ...(picture.step ? { durationMs: picture.step.seconds * 1000 } : {}),
            }])),
          } : null}
          formatExecutionLabel={snapshot => snapshot.outputSummary ?? "Preview"}
          renderExecutionDetails={({ node }) => {
            const picture = pictures.current.get(previewId(node.id));
            return picture ? <img src={picture.thumbnail} alt={"Last preview of " + node.label} /> : null;
          }}
          nodeTemplates={modules.palette}
          renderNodeTemplate={template => (
            <span className="r077-template" style={{borderColor: categories.get(template.kind ?? template.id)}} title={template.description || template.label}>
              <span className="sr-only">Add </span>
              <span>{template.label}</span>
              {template.description ? <small aria-hidden="true">{template.description}</small> : null}
            </span>
          )}
          onDocumentChange={next => {
            try {
              if (trail.some(id => branch.nodes.some(n => n.id === id) && !next.nodes.some(n => n.id === id)))
                throw new Error("Return to the parent before deleting this branch.");
              modules.change(mergeBranch(modules.scope, branch, next));
              setError(undefined);
            } catch (reason) { setError(messageFor(reason)); }
          }}
          onSelectionChange={(selection) =>
            setSelectedNode(selection?.type === "node" ? { id: selection.id, label: selection.node.label } : undefined)
          }
          overlayBehavior={workspace.panels}
          chrome={{
            toolbar: focus ? "hidden" : view === "preview"
              ? controller => <PreviewSettings controller={controller} />
              : controller => <StudioCommands controller={controller} workspace={workspace} />,
            ...(focus || view === "preview" ? { palette: "hidden", inspector: "hidden" } : {}),
          }}
          renderToolbarActions={({ selection }) => {
            const count = selection.nodeIds.length + selection.edgeIds.length + (selection.groupIds?.length ?? 0);
            const single = count === 1 && selectedNode;
            const picture = single && pictures.current.get(previewId(single.id));
            const finishId = single && branch.nodes.find(node => node.id === single.id)?.data?.finish;
            const finish = single && typeof finishId === "number" &&
              !branch.edges.some(edge => edge.targetNodeId === single.id && edge.targetPortId === "finish") &&
              optional.stockFinishes?.[finishId];
            return (
              <div className="r077-selection" data-active={count > 0} role="group" aria-label="Current selection">
                <span>{single ? single.label : count ? count + " selected" : "No selection"}</span>
                {single && modules.controls(branch.nodes.find(node => node.id === single.id))}
                {finish && <span className="r077-finish"><span style={{backgroundColor: finish.colour}} />{finish.name}</span>}
                {picture && <button className="r077-picture" type="button" onClick={() => setView("preview")}>
                  <img src={picture.thumbnail} alt={"Preview " + single.label} />{pictureLabel(picture)}
                </button>}
                {optional.familyGraph && single && !trail.includes(single.id) && (
                  <button type="button" onClick={() => navigate([...trail, single.id])}>Focus {single.label}</button>
                )}
                {families && dependency && count <= 1 && (
                  <button type="button" popoverTarget="definition-uses">
                    Revision {families.definitions[dependency]?.revision} · {uses.length} assemblies
                  </button>
                )}
                {nodeViewer && single && (
                  <a href={nodeViewer} target="_blank" rel="noopener" aria-label={project.nodeViewerAction + ": " + single.label}>
                    {project.nodeViewerAction}
                  </a>
                )}
              </div>
            );
          }}
          showGraphStats={false}
          showShortcutHint={false}
        />
        {view !== "graph" && (
          <PreviewPane key={JSON.stringify(modules.path)} document={previewDocument} onPicture={pictures.record}
            selected={selectedNode && { ...selectedNode, id: previewId(selectedNode.id) }}
            workflow={modules.preview ? () => buildWorkflowEditorDocumentFile(previewDocument) : saved}
            onClose={() => setView("graph")} />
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
  const linked: FamilyLibrary | undefined = Array.isArray(data?.assemblies) ? data : undefined;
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
