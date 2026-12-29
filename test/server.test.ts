import { afterEach, expect, test } from 'bun:test';
import { mkdtemp, mkdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Notify, PreviewOptions, Project, WorkflowFile } from '../src/project.ts';
import { serveStudio } from '../src/server.ts';

const initial = { kind: 'ribbon-graph', nodes: [{ id: 'ribbon', segments: 1 }] };
const authored = { kind: 'ribbon-graph', nodes: [{ id: 'ribbon', segments: 3 }] };
// A ZIP with one stored entry, viewer.html, from the three-segment fixture.
const archive = Buffer.from(
  'UEsDBBQAAAAAAAAAIQDxF3BeFQAAABUAAAALAAAAdmlld2VyLmh0bWw8bWFpbj5SaWJib24gMzwvbWFpbj5QSwECFAMUAAAAAAAAACEA8RdwXhUAAAAVAAAACwAAAAAAAAAAAAAAgAEAAAAAdmlld2VyLmh0bWxQSwUGAAAAAAEAAQA5AAAAPgAAAAAA',
  'base64',
);
const hosts = new Set<Bun.Server<undefined>>();
const scratch = new Set<string>();

afterEach(async () => {
  for (const host of hosts) host.stop(true);
  hosts.clear();
  await Promise.all([...scratch].map(folder => rm(folder, { recursive: true, force: true })));
  scratch.clear();
});

/** The host reads nothing in a project's graph, so this one is not in the editor's format. */
type Ribbon = { file: WorkflowFile & { nodes: [{ id: string; segments: number }] } };
type RibbonOptions = {
  beforeCompile?: () => unknown;
  beforeBake?: (signal: AbortSignal) => unknown;
  supportsCancellation?: boolean;
  preview?: boolean;
  beforePreview?: (signal: AbortSignal, segments: number) => unknown;
};
type Studio = ReturnType<typeof listen>;

function fixture(out: string, { beforeCompile, beforeBake, supportsCancellation, preview, beforePreview }: RibbonOptions = {}) {
  const runDirectory = (id: string) => join(out, 'runs', id);
  // A project with a preview: one node of the graph, made into files outside runs/, with what it is doing on the way.
  const previewing = !preview ? {} : {
    previews: join(out, 'previews'),
    previewViewer: () => '<main>Ribbon preview</main>',
    async preview(source: string, node: string, { signal, notify }: PreviewOptions) {
      const file = JSON.parse(source);
      if (node !== 'ribbon') throw new Error('The graph has no node called ' + node);
      const segments = file.nodes[0].segments;
      notify('Cutting ' + segments + ' segments');
      await beforePreview?.(signal, segments);
      const key = 'ribbon-' + segments;
      await mkdir(join(out, 'previews', key), { recursive: true });
      await Bun.write(join(out, 'previews', key, 'ribbon.txt'), 'ribbon ' + segments);
      return { node: { id: 'ribbon', label: 'Ribbon' }, outputs: [{ socket: 'Ribbon', model: '/previews/' + key + '/ribbon.txt' }] };
    },
  };
  return {
    ...previewing,
    out,
    supportsCancellation,
    maxDocumentBytes: 8192,
    workflow: join(out, 'ribbon.workflow.json'),
    author: (graph: Ribbon['file']) => '<main>Ribbon editor ' + graph.nodes[0].segments + '</main>',
    async compile(source: string): Promise<Ribbon> {
      const file = JSON.parse(source);
      if (file?.kind !== 'ribbon-graph' || file.nodes?.length !== 1 || file.nodes[0]?.id !== 'ribbon'
        || ![1, 2, 3].includes(file.nodes[0].segments)) throw new Error('Expected one ribbon node with 1–3 segments');
      await beforeCompile?.();
      return { file };
    },
    async bake({ file }: Ribbon, id: string, emit: Notify, { signal }: { signal: AbortSignal }) {
      emit('Assemble ribbon');
      await beforeBake?.(signal);
      const run = runDirectory(id);
      const path = '/runs/' + id;
      const segments = file.nodes[0].segments;
      await mkdir(join(run, 'ribbon'), { recursive: true });
      await Promise.all([
        Bun.write(join(run, 'workflow.json'), JSON.stringify(file)),
        Bun.write(join(run, 'viewer.html'), '<main>Ribbon ' + segments + '</main>'),
        Bun.write(join(run, 'ribbon', 'recipe.json'), JSON.stringify({ segments })),
        Bun.write(join(run, 'ribbon', 'parts.txt'), 'ribbon ' + segments),
        Bun.write(join(run, 'ribbon', 'model.glb'), Buffer.from([0x67, 0x6c, 0x54, 0x46])),
        Bun.write(join(run, 'ribbon', 'descriptor.json'), JSON.stringify({ segments })),
        Bun.write(join(run, 'ribbon', 'provenance.json'), JSON.stringify({ producer: 'ribbon' })),
        Bun.write(join(run, 'offline.zip'), archive),
        Bun.write(join(run, 'intermediate.log'), 'fixture build log'),
      ]);
      await Bun.write(join(run, 'receipt.json'), JSON.stringify({
        status: 'completed', events: ['Assemble ribbon'], viewer: path + '/viewer.html',
        receipt: path + '/receipt.json', offline: path + '/offline.zip',
        assetOutputs: [{ key: 'ribbon', recipe: path + '/ribbon/recipe.json', archive: path + '/ribbon/parts.txt',
          model: path + '/ribbon/model.glb', descriptor: path + '/ribbon/descriptor.json', provenance: path + '/ribbon/provenance.json' }],
      }));
      return run;
    },
    async completed(id: string) {
      const receipt = Bun.file(join(runDirectory(id), 'receipt.json'));
      return await receipt.exists() ? receipt.json() : undefined;
    },
    offline: async (id: string) => join(runDirectory(id), 'offline.zip'),
  } satisfies Project<Ribbon>;
}

async function start(options?: RibbonOptions) {
  const out = await mkdtemp(join(tmpdir(), 'procgen-ribbon-'));
  scratch.add(out);
  return listen(fixture(out, options));
}

function listen(project: ReturnType<typeof fixture>) {
  const host = serveStudio(project, initial as unknown as WorkflowFile, 0);
  hosts.add(host);
  return { host, project, get: (path: string, init?: RequestInit) => fetch(new URL(path, host.url), init) };
}

function submit(studio: Studio, document: unknown = authored, headers: Record<string, string> = { 'Content-Type': 'application/json' }) {
  return studio.get('/api/runs', { method: 'POST', headers, body: JSON.stringify(document) });
}

async function waitForRun(studio: Studio, id: string, status: string) {
  const deadline = Date.now() + 2000;
  let outcome;
  do {
    const response = await studio.get('/api/runs/' + id);
    expect(response.status).toBe(200);
    outcome = await response.json();
    if (outcome.status === status) return outcome;
    if (outcome.status === 'failed') throw new Error(outcome.error);
    await Bun.sleep(5);
  } while (Date.now() < deadline);
  throw new Error('Expected ' + status + ', received ' + outcome.status);
}

test('reopens a saved independent workflow and serves its products after restart', async () => {
  const studio = await start();
  expect(await (await studio.get('/studio')).text()).toContain('Ribbon editor 1');
  const response = await submit(studio, authored, { 'Content-Type': 'application/json', Origin: studio.host.url.origin });
  expect(response.status).toBe(202);
  const { id } = await response.json();
  const outcome = await waitForRun(studio, id, 'completed');

  studio.host.stop(true);
  hosts.delete(studio.host);
  const restarted = listen(fixture(studio.project.out));
  expect(await (await restarted.get('/api/runs/' + id)).json()).toEqual(outcome);
  expect(await (await restarted.get('/studio?run=' + id)).text()).toContain('Ribbon editor 3');
  const link = await restarted.get('/runs/' + id + '/workflow.html', { redirect: 'manual' });
  expect(link.status).toBe(302);
  expect(link.headers.get('Location')).toBe(new URL('/studio?run=' + id, restarted.host.url).href);
  expect(await (await restarted.get('/runs/' + id + '/workflow.json')).json()).toEqual(authored);
  expect(await (await restarted.get(outcome.viewer)).text()).toBe('<main>Ribbon 3</main>');

  const [product] = outcome.assetOutputs;
  const recipe = await restarted.get(product.recipe);
  expect(recipe.headers.get('Content-Disposition')).toBe('attachment; filename="ribbon.recipe.json"');
  expect(await recipe.json()).toEqual({ segments: 3 });
  const parts = await restarted.get(product.archive);
  expect(parts.headers.get('Content-Disposition')).toBe('attachment; filename="parts.txt"');
  expect(await parts.text()).toBe('ribbon 3');
  for (const [role, filename, content] of [
    ['model', 'ribbon.model.glb', 'glTF'],
    ['descriptor', 'ribbon.descriptor.json', '{"segments":3}'],
    ['provenance', 'ribbon.provenance.json', '{"producer":"ribbon"}'],
  ] as const) {
    const response = await restarted.get(product[role]);
    expect(response.headers.get('Content-Disposition')).toBe('attachment; filename="' + filename + '"');
    expect(await response.text()).toBe(content);
  }
  const offline = await restarted.get(outcome.offline);
  expect(offline.headers.get('Content-Type')).toBe('application/zip');
  expect(offline.headers.get('Content-Disposition')).toBe('attachment; filename="offline.zip"');
  expect(Buffer.from(await offline.arrayBuffer())).toEqual(archive);
});

test('cancellation reaches an opted-in project and publishes no partial output', async () => {
  let first = true;
  const studio = await start({ supportsCancellation: true, beforeBake(signal) {
    if (first) {
      first = false;
      return new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        signal.throwIfAborted();
      });
    }
  } });
  const { id, cancellable } = await (await submit(studio)).json();
  expect(cancellable).toBe(true);
  const path = '/api/runs/' + id;
  expect((await studio.get(path, { method: 'DELETE', headers: { Origin: 'https://foreign.example' } })).status).toBe(403);
  expect((await studio.get(path, { method: 'DELETE' })).status).toBe(202);
  await waitForRun(studio, id, 'cancelled');
  expect((await studio.get('/runs/' + id + '/workflow.json')).status).toBe(404);
  expect((await studio.get(path, { method: 'DELETE' })).status).toBe(409);
  const next = await (await submit(studio)).json();
  await waitForRun(studio, next.id, 'completed');
});

test('rejects invalid submissions and limits reads to published files inside the run', async () => {
  const studio = await start();
  const foreign = { 'Content-Type': 'application/json', Origin: 'https://foreign.example' };
  expect((await submit(studio, authored, foreign)).status).toBe(403);
  const otherHost = new URL(studio.host.url);
  otherHost.hostname = 'localhost';
  expect((await fetch(new URL('/studio', otherHost))).status).toBe(403);
  expect((await submit(studio, authored, { 'Content-Type': 'text/plain' })).status).toBe(415);
  const invalid = await submit(studio, { ...authored, nodes: [] });
  expect(invalid.status).toBe(400);
  expect(await invalid.json()).toEqual({ error: 'Expected one ribbon node with 1–3 segments' });
  const malformed = await studio.get('/api/runs', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{',
  });
  expect(malformed.status).toBe(400);
  const oversized = await studio.get('/api/runs', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...authored, extra: 'x'.repeat(studio.project.maxDocumentBytes) }),
  });
  expect(oversized.status).toBe(413);
  expect((await studio.get('/api/runs/' + crypto.randomUUID())).status).toBe(404);

  const accepted = await submit(studio);
  expect(accepted.status).toBe(202);
  const { id } = await accepted.json();
  const outcome = await waitForRun(studio, id, 'completed');
  expect((await studio.get('/runs/' + id + '/intermediate.log')).status).toBe(404);

  const outside = join(studio.project.out, 'outside.html');
  await Bun.write(outside, 'outside fixture data');
  const viewer = join(studio.project.out, 'runs', id, 'viewer.html');
  await rm(viewer);
  await symlink(outside, viewer);
  const escaped = await studio.get(outcome.viewer);
  expect(escaped.status).toBe(400);
  expect(await escaped.json()).toEqual({ error: 'Artifact outside the run directory' });
});

test('admits only one of two submissions that finish compilation together', async () => {
  const bothCompiling = Promise.withResolvers<void>();
  const releaseBuild = Promise.withResolvers<void>();
  let compilations = 0;
  const studio = await start({
    beforeCompile() {
      if (++compilations === 2) bothCompiling.resolve();
      return bothCompiling.promise;
    },
    beforeBake: () => releaseBuild.promise,
  });
  try {
    const responses = await Promise.all([submit(studio), submit(studio)]);
    expect(responses.map(response => response.status).sort()).toEqual([202, 409]);
    const { id } = await responses.find(response => response.status === 202)!.json();
    expect((await waitForRun(studio, id, 'running')).events).toEqual(['Assemble ribbon']);
    expect((await studio.get('/runs/' + id + '/viewer.html')).status).toBe(404);
    expect((await submit(studio)).status).toBe(409);
    releaseBuild.resolve();
    expect((await waitForRun(studio, id, 'completed')).viewer).toBe('/runs/' + id + '/viewer.html');
  } finally {
    releaseBuild.resolve();
  }
});

function preview(studio: Studio, body: unknown, headers: Record<string, string> = { 'Content-Type': 'application/json' }) {
  return studio.get('/api/preview', { method: 'POST', headers, body: JSON.stringify(body) });
}
/** A preview's lines without the ones that only keep the connection open. */
const lines = async (response: Response) => (await response.text()).trim().split('\n').map(line => JSON.parse(line)).filter(line => !line.waiting);

test('previews one node of the graph in the editor, says what it is doing and keeps its files out of the runs', async () => {
  const studio = await start({ preview: true });
  const response = await preview(studio, { workflow: authored, node: 'ribbon', pane: 'pane-1' });
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('application/x-ndjson');
  const [phase, { result }] = await lines(response);
  expect(phase).toEqual({ phase: 'Cutting 3 segments' });
  expect(result).toEqual({ node: { id: 'ribbon', label: 'Ribbon' }, outputs: [{ socket: 'Ribbon', model: '/previews/ribbon-3/ribbon.txt' }] });
  expect(await (await studio.get(result.outputs[0].model)).text()).toBe('ribbon 3');
  expect(await (await studio.get('/studio/preview-viewer')).text()).toBe('<main>Ribbon preview</main>');
  // No run was made, and a preview is not reachable as one: no status, no artifact, no receipt.
  expect(await Bun.file(join(studio.project.out, 'runs')).exists()).toBe(false);
  expect((await studio.get('/runs/ribbon-3/ribbon.txt')).status).toBe(404);
  expect((await studio.get('/api/runs/ribbon-3')).status).toBe(404);
  // Only files inside the preview directory are served.
  await Bun.write(join(studio.project.out, 'secret.txt'), 'outside');
  expect((await studio.get('/previews/%2e%2e/secret.txt')).status).not.toBe(200);
  await symlink(join(studio.project.out, 'secret.txt'), join(studio.project.out, 'previews', 'ribbon-3', 'link.txt'));
  expect((await studio.get('/previews/ribbon-3/link.txt')).status).toBe(400);
  // A failure is the stream's last line, not a broken connection.
  expect(await lines(await preview(studio, { workflow: authored, node: 'bow', pane: 'pane-1' }))).toEqual([{ error: 'The graph has no node called bow' }]);
});

test('a project without a preview offers none', async () => {
  const studio = await start();
  const response = await preview(studio, { workflow: authored, node: 'ribbon', pane: 'pane-1' });
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ error: 'This project has no preview' });
  expect((await studio.get('/studio/preview-viewer')).status).toBe(404);
  expect((await studio.get('/previews/ribbon-3/ribbon.txt')).status).toBe(404);
});

test('a newer preview on the same pane gives the older one up; another pane is left alone', async () => {
  const waiting = new Map<number, { signal: AbortSignal; resolve: (value?: unknown) => void }>();
  const studio = await start({ preview: true, beforePreview: (signal, segments) => segments === 3 ? undefined : new Promise(resolve => {
    waiting.set(segments, { signal, resolve });
    signal.addEventListener('abort', resolve, { once: true });
  }) });
  const graph = (segments: number) => ({ kind: 'ribbon-graph', nodes: [{ id: 'ribbon', segments }] });
  const first = preview(studio, { workflow: graph(1), node: 'ribbon', pane: 'pane-1' });
  const other = preview(studio, { workflow: graph(2), node: 'ribbon', pane: 'pane-2' });
  while (waiting.size < 2) await Bun.sleep(2);
  const [, newest] = await lines(await preview(studio, { workflow: graph(3), node: 'ribbon', pane: 'pane-1' }));
  expect(newest.result.outputs[0].model).toBe('/previews/ribbon-3/ribbon.txt');
  expect(waiting.get(1)!.signal.aborted).toBe(true);
  expect(await lines(await first)).toEqual([{ phase: 'Cutting 1 segments' }, { superseded: true }]);
  expect(waiting.get(2)!.signal.aborted).toBe(false);
  waiting.get(2)!.resolve();
  expect((await lines(await other)).at(-1).result.outputs[0].model).toBe('/previews/ribbon-2/ribbon.txt');
});

test('rejects invalid preview requests', async () => {
  const studio = await start({ preview: true });
  const json = { 'Content-Type': 'application/json' };
  expect((await preview(studio, { workflow: authored, node: 'ribbon', pane: 'pane-1' }, { ...json, Origin: 'http://elsewhere.example' })).status).toBe(403);
  expect((await preview(studio, { workflow: authored, node: 'ribbon', pane: 'pane-1' }, { 'Content-Type': 'text/plain' })).status).toBe(415);
  for (const body of [{ workflow: authored, pane: 'pane-1' }, { workflow: authored, node: '', pane: 'pane-1' }, { workflow: authored, node: 'ribbon' },
    { workflow: authored, node: 'ribbon', pane: 'a pane' }, [authored]]) {
    const response = await preview(studio, body);
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe('Expected a workflow, the node to preview and the pane asking');
  }
  const large = { ...authored, padding: 'x'.repeat(8192) };
  expect((await preview(studio, { workflow: large, node: 'ribbon', pane: 'pane-1' })).status).toBe(413);
});
