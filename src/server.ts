import { realpath } from 'node:fs/promises';
import { basename, join, relative, sep } from 'node:path';
import { downloadRoles } from './asset-downloads.ts';
import { batchConcurrency, batchIdPattern, prepareBatch, readBatch, runBatch, type BatchManifest } from './batches.ts';
import { comparePage } from './compare.ts';
import { isMissingFile, messageOf, type CompiledWorkflow, type CompletedRun, type Project, type WorkflowFile } from './project.ts';

const runId = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}';
const poll = new RegExp('^/api/runs/(' + runId + ')$');
const batchPoll = new RegExp('^/api/batches/(' + runId + ')$');
// A batch request carries the workflow plus a short list of varied settings.
const batchOverheadBytes = 16 * 1024;
const artifact = new RegExp('^/runs/(' + runId + ')/(.+)$');
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
const message = messageOf;

/** A batch as the server reports it: its manifest, and while this server runs it, its events. */
export type BatchView = Partial<Omit<BatchManifest, 'status'>> & { status?: BatchManifest['status'] | 'failed'; events?: string[]; error?: string };
type BatchJob = { manifest?: BatchManifest; events: string[]; controller?: AbortController | undefined; error?: string };
type RunJob = { status: 'running'; events: string[] } | CompletedRun | { status: 'cancelled'; events: string[] } | { status: 'failed'; events: string[]; error: string };

/** A file inside `root`, by its real path: a link that leaves the directory is refused. */
async function fileInside(root: string, name: string, outside: string) {
  const target = await realpath(join(root, name));
  const child = relative(root, target);
  if (!child || child.startsWith('..' + sep) || child === '..') throw new Error(outside);
  return Bun.file(target);
}

async function runFile(out: string, id: string, name: string) {
  return fileInside(join(await realpath(join(out, 'runs')), id), name, 'Artifact outside the run directory');
}

const previewFile = new RegExp('^/previews/(.+)$');
const paneId = /^[A-Za-z0-9_-]{1,64}$/;
// A preview's response is silent while a producer builds: a line every few seconds keeps the connection open.
const previewKeepAliveMs = 3000;

function refuseSubmission(request: Request, url: URL, type = 'application/json') {
  if (request.headers.has('Origin') && request.headers.get('Origin') !== url.origin) return json({ error: 'Foreign origin' }, 403);
  if (request.headers.get('Content-Type')?.split(';')[0] !== type) return json({ error: 'Expected ' + type }, 415);
  return undefined;
}

function dropOldest(jobs: Map<string, unknown>, limit: number) {
  const [oldest] = jobs.keys();
  if (jobs.size > limit && oldest !== undefined) jobs.delete(oldest);
}

export function serveStudio<Compiled extends CompiledWorkflow>(project: Project<Compiled>, initial: WorkflowFile, port: number): Bun.Server<undefined> {
  const jobs = new Map<string, RunJob>();
  const cancellations = new Map<string, AbortController>();
  const batches = new Map<string, BatchJob>();
  // The preview each editor pane waits for. A newer request from the pane gives the older one up.
  const previews = new Map<string, AbortController>();
  let active = false;
  const tooLarge = () => json({ error: 'The workflow exceeds ' + project.maxDocumentBytes + ' bytes' }, 413);
  const batchState = async (id: string): Promise<BatchView | undefined> => {
    const job = batches.get(id);
    if (job) return { ...job.manifest, events: job.events, ...(job.error ? { status: 'failed', error: job.error } : {}) };
    return readBatch(project.out, id);
  };
  const server: Bun.Server<undefined> = Bun.serve({ hostname: '127.0.0.1', port, maxRequestBodySize: project.blend?.limit ?? (project.maxDocumentBytes + batchOverheadBytes), async fetch(request): Promise<Response> {
    const url = new URL(request.url);
    if (url.host !== server.url.host) return json({ error: 'Use the local studio address' }, 403);
    try {
      const importing = url.pathname === '/api/blend/import';
      if (project.blend && request.method === 'POST' && (importing || url.pathname === '/api/blend/export')) {
        const refused = refuseSubmission(request, url, importing ? 'application/octet-stream' : 'application/json');
        if (refused) return refused;
        if (active) return json({ error: 'A workflow is already running' }, 409);
        active = true;
        server.timeout(request, 0);
        try {
          if (importing) return json(await project.blend.read(new Uint8Array(await request.arrayBuffer())));
          const text = await request.text();
          if (Buffer.byteLength(text) > project.maxDocumentBytes) return tooLarge();
          const result = await project.blend.write(await project.compile(text));
          return new Response(result.bytes, { headers: { 'Content-Type': 'application/octet-stream', 'X-Blender-Mode': result.mode,
            'Content-Disposition': 'attachment; filename="workflow.blend"', 'Cache-Control': 'no-store' } });
        } finally { active = false; }
      }
      if (Number(request.headers.get('Content-Length')) > project.maxDocumentBytes + batchOverheadBytes) return tooLarge();
      if (request.method === 'GET' && url.pathname === '/') return Response.redirect(new URL('/studio', server.url).href);
      if (request.method === 'GET' && url.pathname === '/studio/compare') {
        const id = url.searchParams.get('batch') ?? '';
        if (!batchIdPattern.test(id)) return json({ error: 'Invalid batch ID' }, 400);
        const manifest = await batchState(id);
        if (!manifest) return json({ error: 'Unknown batch' }, 404);
        return new Response(comparePage(manifest), { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
      }
      if (request.method === 'POST' && url.pathname === '/api/batches') {
        const refused = refuseSubmission(request, url);
        if (refused) return refused;
        if (active) return json({ error: 'A workflow is already running' }, 409);
        const body = JSON.parse(await request.text());
        if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new Error('Expected a workflow and the settings to vary');
        if (Buffer.byteLength(JSON.stringify(body.workflow ?? null)) > project.maxDocumentBytes) return tooLarge();
        const concurrency = batchConcurrency(body.concurrency, project);
        const prepared = await prepareBatch(project, body.workflow, body.axes);
        if (active) return json({ error: 'A workflow is already running' }, 409);
        const id = crypto.randomUUID();
        const controller = new AbortController();
        const job: BatchJob = { events: [], controller };
        active = true;
        batches.set(id, job);
        dropOldest(batches, 16);
        void runBatch(project, prepared, { id, concurrency, signal: controller.signal,
          emit: line => { if (job.events.length < 5000) job.events.push(line); },
          onChange: manifest => { job.manifest = manifest; } })
          .catch(error => { job.error = message(error); })
          .finally(() => { job.controller = undefined; active = false; });
        return json({ id, count: prepared.variations.length, compare: '/studio/compare?batch=' + id }, 202);
      }
      const polledBatch = batchPoll.exec(url.pathname)?.[1];
      if (request.method === 'GET' && polledBatch) {
        const state = await batchState(polledBatch);
        return state ? json(state) : json({ error: 'Unknown batch' }, 404);
      }
      if (request.method === 'DELETE' && polledBatch) {
        if (request.headers.has('Origin') && request.headers.get('Origin') !== url.origin) return json({ error: 'Foreign origin' }, 403);
        const controller = batches.get(polledBatch)?.controller;
        if (!controller) return json({ error: 'No running batch at this address' }, 409);
        controller.abort(new Error('Variations cancelled'));
        return json({ status: 'cancelling' }, 202);
      }
      if (request.method === 'GET' && url.pathname === '/studio') {
        const id = url.searchParams.get('run');
        const file = id && new RegExp('^' + runId + '$').test(id)
          ? await (await runFile(project.out, id, 'workflow.json')).json() : initial;
        return new Response(project.author(file), { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
      }
      // A preview: one node of the graph as it is in the editor, and what it depends on, made by the project outside
      // runs/. It is no run: nothing here gives it a run ID, a receipt or a place among the published artifacts.
      if (request.method === 'GET' && url.pathname === '/studio/preview-viewer') {
        if (!project.previewViewer) return json({ error: 'This project has no preview' }, 404);
        return new Response(await project.previewViewer(), { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
      }
      if (request.method === 'POST' && url.pathname === '/api/preview') {
        const refused = refuseSubmission(request, url);
        if (refused) return refused;
        if (!project.preview) return json({ error: 'This project has no preview' }, 404);
        const body = JSON.parse(await request.text());
        if (body === null || typeof body !== 'object' || Array.isArray(body) || typeof body.node !== 'string' || !body.node ||
            typeof body.pane !== 'string' || !paneId.test(body.pane)) {
          throw new Error('Expected a workflow, the node to preview and the pane asking');
        }
        const workflow = JSON.stringify(body.workflow ?? null);
        if (Buffer.byteLength(workflow) > project.maxDocumentBytes) return tooLarge();
        const { preview } = project, controller = new AbortController();
        previews.get(body.pane)?.abort();
        previews.set(body.pane, controller);
        request.signal.addEventListener('abort', () => controller.abort(), { once: true });
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          async start(sink) {
            const line = (value: unknown) => { try { sink.enqueue(encoder.encode(JSON.stringify(value) + '\n')); } catch { /* the pane left */ } };
            const alive = setInterval(() => line({ waiting: true }), previewKeepAliveMs);
            try {
              const result = await preview(workflow, body.node, { signal: controller.signal, notify: phase => line({ phase }) });
              line(controller.signal.aborted ? { superseded: true } : { result });
            } catch (error) {
              line(controller.signal.aborted ? { superseded: true } : { error: message(error) });
            } finally {
              clearInterval(alive);
              if (previews.get(body.pane) === controller) previews.delete(body.pane);
              try { sink.close(); } catch { /* the pane left */ }
            }
          },
          cancel() { controller.abort(); },
        });
        return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' } });
      }
      const previewed = previewFile.exec(url.pathname)?.[1];
      if (request.method === 'GET' && previewed) {
        if (!project.previews) return json({ error: 'This project has no preview' }, 404);
        const file = await fileInside(await realpath(project.previews), decodeURIComponent(previewed), 'File outside the preview directory');
        return new Response(file, { headers: { 'Cache-Control': 'no-store' } });
      }
      if (request.method === 'POST' && url.pathname === '/api/runs') {
        const refused = refuseSubmission(request, url);
        if (refused) return refused;
        if (active) return json({ error: 'A workflow is already running' }, 409);
        const text = await request.text();
        if (Buffer.byteLength(text) > project.maxDocumentBytes) return tooLarge();
        const compiled = await project.compile(text);
        if (active) return json({ error: 'A workflow is already running' }, 409);
        const id = crypto.randomUUID();
        const events: string[] = [];
        const controller = project.supportsCancellation ? new AbortController() : undefined;
        if (controller) cancellations.set(id, controller);
        active = true;
        jobs.set(id, { status: 'running', events });
        const finish = (job: RunJob) => { if (jobs.has(id)) jobs.set(id, job); };
        dropOldest(jobs, 64);
        void Promise.resolve().then(() => project.bake(compiled, id, label => { events.push(label); }, { signal: controller?.signal })).then(async () => {
          cancellations.delete(id);
          const outcome = await project.completed(id);
          if (!outcome) throw new Error('The build produced no completed run');
          finish({ ...outcome, events });
        }).catch((error: unknown) => finish(controller?.signal.aborted ? { status: 'cancelled', events } :
          { status: 'failed', events, error: message(error) })).finally(() => { cancellations.delete(id); active = false; });
        return json({ id, cancellable: Boolean(controller) }, 202);
      }
      const polled = poll.exec(url.pathname)?.[1];
      if (request.method === 'DELETE' && polled) {
        if (request.headers.has('Origin') && request.headers.get('Origin') !== url.origin) return json({ error: 'Foreign origin' }, 403);
        const controller = cancellations.get(polled);
        if (!controller) return json({ error: 'No cancellable run at this address' }, 409);
        controller.abort();
        return json({ status: 'cancelling' }, 202);
      }
      if (request.method === 'GET' && polled) {
        const result = jobs.get(polled) ?? await project.completed(polled);
        return result ? json(result) : json({ error: 'Unknown run' }, 404);
      }
      const [, id, name] = artifact.exec(url.pathname) ?? [];
      if (request.method !== 'GET' || !id || !name) return json({ error: 'Not found' }, 404);
      const run = await project.completed(id);
      if (!run) return json({ error: 'Unknown run' }, 404);
      if (name === 'workflow.html') return Response.redirect(new URL('/studio?run=' + id, server.url).href);
      if (url.pathname === run.offline && project.offline) {
        const archive = await project.offline(id, run.assetOutputs);
        return new Response(Bun.file(archive), { headers: { 'Content-Type': 'application/zip',
          'Content-Disposition': 'attachment; filename="' + (project.offlineFilename ?? basename(archive)) + '"' } });
      }
      const product = run.assetOutputs?.find(item => downloadRoles.some(role => item[role] === url.pathname));
      if (name !== 'workflow.json' && url.pathname !== run.viewer && url.pathname !== run.receipt && !product) {
        return json({ error: 'Unknown artifact' }, 404);
      }
      const file = await runFile(project.out, id, name);
      if (!product) return new Response(file);
      const filename = basename(name).replace(/^(recipe|descriptor|provenance|receipt)\.json$|^model\.glb$/, base => product.key + '.' + base).replace(/[^a-zA-Z0-9._-]/g, '_');
      return new Response(file, { headers: { 'Content-Disposition': 'attachment; filename="' + filename + '"' } });
    } catch (error) { return json({ error: message(error) }, isMissingFile(error) ? 404 : 400); }
  } });
  return server;
}
