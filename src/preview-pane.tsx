// The editor's preview pane: the output of one node, drawn beside the graph and made again whenever something it
// depends on changes (a committed value, a checkbox or menu, a wire). Open, it asks the local Studio for a preview of
// the node (POST /api/preview) and hands the result to the project's viewer page in the frame. Closed, it is not
// mounted, and nothing is computed. A preview is not a run: Run workflow makes the verified output.
import { useEffect, useMemo, useRef, useState } from "react";
import type { WorkflowEditorDocument } from "@moritzbrantner/workflow-editor/core";
import { describeSteps, previewSignature, seconds, type PreviewStep } from "./preview-logic";

type Target = { id: string; label: string };
type Output = { socket: string; description: string; material?: boolean; model: string; sidecar?: string | null };
type Result = { node: Target; group?: string | null; description?: string; value?: unknown; outputs: Output[]; steps: PreviewStep[] };
type State = {
  status: "idle" | "working" | "shown" | "failed";
  phase?: string | undefined;
  /** The preview the frame shows: the last one that worked. */
  result?: Result;
  /** Seconds from the change in the graph to the picture. */
  seconds?: number;
  /** How many previews this pane has shown. */
  shown: number;
  /** Where the viewer's camera was when it drew the preview. */
  camera?: unknown;
  error?: string | undefined;
};

/** Wait this long after a change before asking, so a burst of edits asks once. */
const settleMs = 120;
const messageFor = (error: unknown) => (error instanceof Error ? error.message : String(error));

function isResult(value: unknown): value is Result {
  const result = value as Result | null;
  return typeof result === "object" && result !== null && Array.isArray(result.outputs) && Array.isArray(result.steps) &&
    typeof result.node?.id === "string";
}

/** The lines of a preview's response as they arrive. */
async function* lines(response: Response): AsyncGenerator<Record<string, unknown>> {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  for (;;) {
    const { done, value } = await reader.read();
    pending += decoder.decode(value, { stream: !done });
    let end = pending.indexOf("\n");
    while (end >= 0) {
      const line = pending.slice(0, end).trim();
      pending = pending.slice(end + 1);
      if (line) {
        yield JSON.parse(line) as Record<string, unknown>;
      }
      end = pending.indexOf("\n");
    }
    if (done) {
      return;
    }
  }
}

export type NodePicture = { id: string; signature: string; thumbnail: string; triangles?: number; step?: PreviewStep };

export function PreviewPane({
  document,
  selected,
  workflow,
  onClose,
  onPicture,
}: {
  document: WorkflowEditorDocument;
  selected: Target | undefined;
  /** The graph as Save workflow would write it. */
  workflow: () => unknown;
  onClose: () => void;
  onPicture: (picture: NodePicture) => void;
}) {
  const [pinned, setPinned] = useState<Target>();
  const [last, setLast] = useState(selected);
  const [state, setState] = useState<State>({ status: "idle", shown: 0 });
  const frame = useRef<HTMLIFrameElement>(null);
  const frameReady = useRef(false);
  const pane = useRef(`pane-${crypto.randomUUID()}`).current;
  /** The preview handed to the frame, until the frame says it is drawn. */
  const showing = useRef<{ id: number; result: Result; changedAt: number; signature: string }>(undefined);
  const counter = useRef(0);

  useEffect(() => {
    if (selected) {
      setLast(selected);
    }
  }, [selected]);

  // The pinned node stays in view while another is edited; without a pin the selected node is shown, and the last
  // selected one when nothing is.
  const wanted = pinned ?? selected ?? last;
  const node = wanted ? document.nodes.find((candidate) => candidate.id === wanted.id) : undefined;
  const targetId = node?.id;
  const targetLabel = node ? (node.label ?? node.id) : undefined;
  const signature = useMemo(() => (targetId ? previewSignature(document, targetId) : undefined), [document, targetId]);

  function post(message: Record<string, unknown>) {
    frame.current?.contentWindow?.postMessage(message, location.origin);
  }

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== location.origin || event.source !== frame.current?.contentWindow) {
        return;
      }
      const message = event.data as { type?: string; id?: number; error?: string; camera?: unknown; thumbnail?: string; triangles?: number } | null;
      if (message?.type === "procgen-studio:preview-ready") {
        frameReady.current = true;
        if (showing.current) {
          post({ type: "procgen-studio:preview-show", id: showing.current.id, outputs: showing.current.result.outputs });
        }
        return;
      }
      const shown = showing.current;
      if (!shown || message?.id !== shown.id) {
        return;
      }
      if (message.type === "procgen-studio:preview-shown") {
        showing.current = undefined;
        if (message.thumbnail) {
          const id = shown.result.node.id;
          const step = shown.result.steps.find(step => step.node === id);
          onPicture({ id, signature: shown.signature, thumbnail: message.thumbnail,
            ...(message.triangles === undefined ? {} : { triangles: message.triangles }), ...(step ? { step } : {}) });
        }
        setState((prior) => ({
          status: "shown", result: shown.result, seconds: (performance.now() - shown.changedAt) / 1000, shown: prior.shown + 1, camera: message.camera,
        }));
      } else if (message.type === "procgen-studio:preview-failed") {
        showing.current = undefined;
        setState((prior) => ({ ...prior, status: "failed", phase: undefined, error: message.error ?? "The preview could not be drawn." }));
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onPicture]);

  useEffect(() => {
    if (!targetId || !signature) {
      return;
    }
    const changedAt = performance.now();
    const id = (counter.current += 1);
    const controller = new AbortController();
    const fail = (reason: unknown) => {
      if (!controller.signal.aborted) {
        setState((prior) => ({ ...prior, status: "failed", phase: undefined, error: messageFor(reason) }));
      }
    };
    const ask = async () => {
      setState((prior) => ({ ...prior, status: "working", phase: "Asking for the preview…", error: undefined }));
      const response = await fetch("/api/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workflow: workflow(), node: targetId, pane }),
        signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
        throw new Error(typeof body?.error === "string" ? body.error : `The local Studio returned HTTP ${response.status}.`);
      }
      for await (const line of lines(response)) {
        if (controller.signal.aborted || line.superseded) {
          return;
        }
        if (typeof line.phase === "string") {
          const phase = line.phase;
          setState((prior) => ({ ...prior, phase }));
        } else if (typeof line.error === "string") {
          throw new Error(line.error);
        } else if (isResult(line.result)) {
          const result = line.result;
          if (result.outputs.length === 0) {
            setState((prior) => ({ status: "shown", result, seconds: (performance.now() - changedAt) / 1000, shown: prior.shown + 1 }));
            return;
          }
          showing.current = { id, result, changedAt, signature };
          setState((prior) => ({ ...prior, phase: "Drawing…" }));
          if (frameReady.current) {
            post({ type: "procgen-studio:preview-show", id, outputs: result.outputs });
          }
          return;
        }
      }
      throw new Error("The preview ended without a result.");
    };
    const timer = window.setTimeout(() => void ask().catch(fail), settleMs);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      if (showing.current?.id === id) showing.current = undefined;
    };
    // `workflow` is this render's: the graph the signature was taken from.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, targetId, pane]);

  const { result } = state;
  const stale = result && targetId && result.node.id !== targetId;
  const working = state.status === "working";
  return (
    <aside
      className="r077-preview"
      aria-label="Preview"
      data-preview-status={state.status}
      data-preview-shown={state.shown}
      data-preview-camera={state.camera === undefined ? undefined : JSON.stringify(state.camera)}
      data-preview-node={state.status === "shown" ? result?.node.id : undefined}
      data-preview-seconds={state.status === "shown" && state.seconds !== undefined ? state.seconds.toFixed(3) : undefined}
      data-preview-ran={result ? result.steps.filter((step) => step.ran === "preview" || step.ran === "ordinary").length : undefined}
      data-preview-reused={result ? result.steps.filter((step) => step.ran === "reused").length : undefined}
    >
      <header>
        <h2>
          {targetLabel ? `Preview: ${targetLabel}` : "Preview"}
          {result?.group && !stale && result.group !== targetLabel && <small>{result.group}</small>}
        </h2>
        <button
          type="button"
          aria-pressed={pinned !== undefined}
          disabled={!targetId}
          title="Keep this node in view while you edit another one"
          onClick={() => setPinned(pinned ? undefined : targetId && targetLabel ? { id: targetId, label: targetLabel } : undefined)}
        >
          {pinned ? "Unpin" : "Pin"}
        </button>
        <button type="button" onClick={() => post({ type: "procgen-studio:preview-fit" })}>
          Fit
        </button>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </header>
      <iframe ref={frame} title={targetLabel ? `Preview of ${targetLabel}` : "Preview"} src="/studio/preview-viewer" />
      <div className="r077-preview-facts">
        {!targetId && <p>Select a node to see what it makes.</p>}
        {result && !stale && result.description && <p>{result.description}</p>}
        {result && !stale && result.outputs.length > 0 && (
          <ul aria-label="Output">
            {result.outputs.map((output) => (
              <li key={output.socket}>
                {output.socket}: {output.description}
              </li>
            ))}
          </ul>
        )}
        {result && !stale && result.outputs.length === 0 && (
          <p>This node gives a value{result.value === undefined ? "" : ` (${JSON.stringify(result.value)})`}. There is no geometry to draw.</p>
        )}
        <p role="status">
          {working && (state.phase ?? "Working…")}
          {state.status === "shown" && result && (
            <>
              {describeSteps(result.steps)}. Picture {seconds(state.seconds ?? 0)} after the change. A preview, not a run: Run workflow makes
              the verified output.
            </>
          )}
        </p>
        {state.status === "failed" && state.error && (
          <p role="alert">
            {state.error}
            {result ? ` The picture shows the last geometry that worked${stale ? `, ${result.node.label}` : ""}.` : ""}
          </p>
        )}
      </div>
    </aside>
  );
}
