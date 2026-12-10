import { realpath } from 'node:fs/promises';
import { basename, join, relative, sep } from 'node:path';
import { downloadRoles } from './asset-downloads.ts';

const runId = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}';
const poll = new RegExp('^/api/runs/(' + runId + ')$');
const artifact = new RegExp('^/runs/(' + runId + ')/(.+)$');
const json = (value, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
const message = error => error instanceof Error ? error.message : String(error);

async function runFile(out, id, name) {
  const root = join(await realpath(join(out, 'runs')), id);
  const target = await realpath(join(root, name));
  const child = relative(root, target);
  if (!child || child.startsWith('..' + sep) || child === '..') throw new Error('Artifact outside the run directory');
  return Bun.file(target);
}

export function serveStudio(project, initial, port) {
  const jobs = new Map();
  const cancellations = new Map();
  let active = false;
  const server = Bun.serve({ hostname: '127.0.0.1', port, maxRequestBodySize: project.maxDocumentBytes, async fetch(request) {
    const url = new URL(request.url);
    if (url.host !== server.url.host) return json({ error: 'Use the local studio address' }, 403);
    try {
      if (request.method === 'GET' && url.pathname === '/') return Response.redirect(new URL('/studio', server.url));
      if (request.method === 'GET' && url.pathname === '/studio') {
        const id = url.searchParams.get('run');
        const file = id && new RegExp('^' + runId + '$').test(id)
          ? await (await runFile(project.out, id, 'workflow.json')).json() : initial;
        return new Response(project.author(file), { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
      }
      if (request.method === 'POST' && url.pathname === '/api/runs') {
        if (request.headers.has('Origin') && request.headers.get('Origin') !== url.origin) return json({ error: 'Foreign origin' }, 403);
        if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/json') return json({ error: 'Expected JSON' }, 415);
        if (active) return json({ error: 'A workflow is already running' }, 409);
        const compiled = await project.compile(await request.text());
        if (active) return json({ error: 'A workflow is already running' }, 409);
        const id = crypto.randomUUID();
        const job = { status: 'running', events: [] };
        const controller = project.supportsCancellation ? new AbortController() : undefined;
        if (controller) cancellations.set(id, controller);
        active = true;
        jobs.set(id, job);
        if (jobs.size > 64) jobs.delete(jobs.keys().next().value);
        void Promise.resolve().then(() => project.bake(compiled, id, label => job.events.push(label), { signal: controller?.signal })).then(async () => {
          cancellations.delete(id);
          const outcome = await project.completed(id);
          if (!outcome) throw new Error('The build produced no completed run');
          Object.assign(job, outcome, { events: job.events });
        }).catch(error => Object.assign(job, controller?.signal.aborted ? { status: 'cancelled' } :
          { status: 'failed', error: message(error) })).finally(() => { cancellations.delete(id); active = false; });
        return json({ id, cancellable: Boolean(controller) }, 202);
      }
      const match = poll.exec(url.pathname);
      if (request.method === 'DELETE' && match) {
        if (request.headers.has('Origin') && request.headers.get('Origin') !== url.origin) return json({ error: 'Foreign origin' }, 403);
        const controller = cancellations.get(match[1]);
        if (!controller) return json({ error: 'No cancellable run at this address' }, 409);
        controller.abort();
        return json({ status: 'cancelling' }, 202);
      }
      if (request.method === 'GET' && match) {
        const result = jobs.get(match[1]) ?? await project.completed(match[1]);
        return result ? json(result) : json({ error: 'Unknown run' }, 404);
      }
      const result = artifact.exec(url.pathname);
      if (request.method !== 'GET' || !result) return json({ error: 'Not found' }, 404);
      const [, id, name] = result;
      const run = await project.completed(id);
      if (!run) return json({ error: 'Unknown run' }, 404);
      if (name === 'workflow.html') return Response.redirect(new URL('/studio?run=' + id, server.url));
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
    } catch (error) { return json({ error: message(error) }, error.code === 'ENOENT' ? 404 : 400); }
  } });
  return server;
}
