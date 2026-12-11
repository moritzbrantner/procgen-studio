// Choose node settings to vary, bake every combination and open the comparison.
import { useEffect, useRef, useState } from "react";
import type { WorkflowEditorDocument } from "@moritzbrantner/workflow-editor/core";
import { expandVariations, maxVariations } from "./variations.mjs";

type Template = {
  kind: string;
  inspectorFields?: { path: string; label: string; kind: string; readOnly?: boolean; options?: readonly { value: string }[] }[];
};
type Axis = { key: string; values: string };
type Batch = {
  status: string;
  error?: string;
  variations: { status: string }[];
};

const variableKinds = new Set(["number", "boolean", "select", "text"]);
const messageFor = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function call(path: string, signal: AbortSignal, init?: RequestInit) {
  const response = await fetch(path, { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) });
  const body: unknown = await response.json();
  if (body === null || typeof body !== "object") throw new TypeError("The local bake server returned an invalid response.");
  const result = body as Record<string, unknown>;
  if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : `HTTP ${response.status}`);
  return result;
}

function settings(document: WorkflowEditorDocument, templates: readonly Template[]) {
  return document.nodes.flatMap((node) => {
    const template = templates.find((item) => item.kind === node.kind);
    return (template?.inspectorFields ?? [])
      .filter((field) => variableKinds.has(field.kind) && !field.readOnly)
      .map((field) => ({
        key: `${node.id}.${field.path}`,
        node: node.label ?? node.id,
        label: field.label,
        kind: field.kind,
        options: field.options?.map((option) => option.value),
        connected: document.edges.some((edge) => edge.targetNodeId === node.id && edge.targetPortId === field.path),
      }));
  });
}

export function VariationsPanel({
  document,
  templates,
  workflow,
  busy,
  onBusyChange,
}: {
  document: WorkflowEditorDocument;
  templates: readonly Template[];
  workflow: () => unknown;
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
}) {
  const choices = settings(document, templates);
  const [axes, setAxes] = useState<Axis[]>([]);
  const [batch, setBatch] = useState<Batch>();
  const [batchId, setBatchId] = useState<string>();
  const [error, setError] = useState<string>();
  const controllerRef = useRef<AbortController>(null);
  useEffect(() => () => controllerRef.current?.abort(), []);

  let count: number | undefined;
  let problem: string | undefined;
  const complete = axes.filter((axis) => axis.key && axis.values.trim());
  if (complete.length) {
    try {
      count = expandVariations(workflow(), complete).variations.length;
    } catch (reason) {
      problem = messageFor(reason);
    }
  }
  const running = batch?.status === "running";

  function update(index: number, change: Partial<Axis>) {
    setAxes((prior) => prior.map((axis, i) => (i === index ? { ...axis, ...change } : axis)));
  }

  async function bake() {
    if (busy || !count) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    setError(undefined);
    onBusyChange(true);
    try {
      const started = await call("/api/batches", controller.signal, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workflow: workflow(), axes: complete }),
      });
      if (typeof started.id !== "string") throw new TypeError("The local bake server did not return a batch identifier.");
      setBatchId(started.id);
      while (!controller.signal.aborted) {
        const state = (await call(`/api/batches/${encodeURIComponent(started.id)}`, controller.signal)) as unknown as Batch;
        setBatch(state);
        if (state.status !== "running") {
          if (state.error) setError(state.error);
          break;
        }
        await new Promise((resolve) => window.setTimeout(resolve, 1000));
      }
    } catch (reason) {
      if (!controller.signal.aborted) setError(messageFor(reason));
    } finally {
      controllerRef.current = null;
      onBusyChange(false);
    }
  }

  async function cancel() {
    if (!batchId) return;
    try {
      await call(`/api/batches/${encodeURIComponent(batchId)}`, new AbortController().signal, { method: "DELETE" });
    } catch (reason) {
      setError(messageFor(reason));
    }
  }

  const done = batch?.variations.filter((entry) => entry.status === "succeeded").length ?? 0;
  const failed = batch?.variations.filter((entry) => entry.status === "failed").length ?? 0;
  return (
    <details className="r077-variations">
      <summary>Variations</summary>
      <div>
        <p>Choose settings and give each a list such as 77, 78, 79 or a range such as 0..10:2.5. Every combination bakes, up to {maxVariations}.</p>
        {axes.map((axis, index) => {
          const selected = choices.find((choice) => choice.key === axis.key);
          const placeholder = selected?.options?.join(", ") ?? (selected?.kind === "boolean" ? "true, false" : "77, 78, 79 or 0..10:2.5");
          return (
            <div className="r077-variation" key={index}>
              <select aria-label="Node" value={selected?.node ?? ""} onChange={(event) =>
                update(index, { key: choices.find((choice) => choice.node === event.currentTarget.value && !choice.connected)?.key ?? "" })}>
                <option value="" disabled>Node</option>
                {[...new Set(choices.map((choice) => choice.node))].map((node) => <option key={node}>{node}</option>)}
              </select>
              <select aria-label="Setting" value={axis.key} onChange={(event) => update(index, { key: event.currentTarget.value })}>
                <option value="" disabled>Setting</option>
                {choices.filter((choice) => choice.node === selected?.node).map((choice) => (
                  <option key={choice.key} value={choice.key} disabled={choice.connected}>
                    {choice.label}{choice.connected ? " (connected)" : ""}
                  </option>
                ))}
              </select>
              <input aria-label="Values" value={axis.values} placeholder={placeholder}
                onChange={(event) => update(index, { values: event.currentTarget.value })} />
              <button type="button" onClick={() => setAxes((prior) => prior.filter((_, i) => i !== index))}>Remove</button>
            </div>
          );
        })}
        <div className="r077-variation-actions">
          <button type="button" onClick={() => setAxes((prior) => [...prior, { key: "", values: "" }])}>Add setting</button>
          <button className="r077-run" type="button" disabled={busy || !count || Boolean(problem)} onClick={() => void bake()}>
            {count ? `Bake ${count} variations` : "Bake variations"}
          </button>
          {running && <button type="button" onClick={() => void cancel()}>Cancel variations</button>}
          {batchId && <a href={`/studio/compare?batch=${encodeURIComponent(batchId)}`} target="_blank" rel="noopener">Compare variations</a>}
          {batch && <span role="status">{done} of {batch.variations.length} baked{failed ? `, ${failed} failed` : ""}{running ? "…" : ""}</span>}
        </div>
        {problem && <p role="alert">{problem}</p>}
        {error && <p role="alert">{error}</p>}
      </div>
    </details>
  );
}
