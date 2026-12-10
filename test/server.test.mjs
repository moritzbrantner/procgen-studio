import { afterEach, expect, test } from 'bun:test';
import { mkdtemp, mkdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serveStudio } from '../src/server.mjs';

const initial = { kind: 'ribbon-graph', nodes: [{ id: 'ribbon', segments: 1 }] };
const authored = { kind: 'ribbon-graph', nodes: [{ id: 'ribbon', segments: 3 }] };
// A ZIP with one stored entry, viewer.html, from the three-segment fixture.
const archive = Buffer.from(
  'UEsDBBQAAAAAAAAAIQDxF3BeFQAAABUAAAALAAAAdmlld2VyLmh0bWw8bWFpbj5SaWJib24gMzwvbWFpbj5QSwECFAMUAAAAAAAAACEA8RdwXhUAAAAVAAAACwAAAAAAAAAAAAAAgAEAAAAAdmlld2VyLmh0bWxQSwUGAAAAAAEAAQA5AAAAPgAAAAAA',
  'base64',
);
const hosts = new Set();
const scratch = new Set();

afterEach(async () => {
  for (const host of hosts) host.stop(true);
  hosts.clear();
  await Promise.all([...scratch].map(folder => rm(folder, { recursive: true, force: true })));
  scratch.clear();
});

function fixture(out, { beforeCompile, beforeBake, supportsCancellation } = {}) {
  const runDirectory = id => join(out, 'runs', id);
  return {
    out,
    supportsCancellation,
    maxDocumentBytes: 8192,
    author: graph => '<main>Ribbon editor ' + graph.nodes[0].segments + '</main>',
    async compile(source) {
      const file = JSON.parse(source);
      if (file?.kind !== 'ribbon-graph' || file.nodes?.length !== 1 || file.nodes[0]?.id !== 'ribbon'
        || ![1, 2, 3].includes(file.nodes[0].segments)) throw new Error('Expected one ribbon node with 1–3 segments');
      await beforeCompile?.();
      return { file };
    },
    async bake({ file }, id, emit, { signal }) {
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
    },
    async completed(id) {
      const receipt = Bun.file(join(runDirectory(id), 'receipt.json'));
      return await receipt.exists() ? receipt.json() : null;
    },
    offline: async id => join(runDirectory(id), 'offline.zip'),
  };
}

async function start(options) {
  const out = await mkdtemp(join(tmpdir(), 'procgen-ribbon-'));
  scratch.add(out);
  return listen(fixture(out, options));
}

function listen(project) {
  const host = serveStudio(project, initial, 0);
  hosts.add(host);
  return { host, project, get: (path, init) => fetch(new URL(path, host.url), init) };
}

function submit(studio, document = authored, headers = { 'Content-Type': 'application/json' }) {
  return studio.get('/api/runs', { method: 'POST', headers, body: JSON.stringify(document) });
}

async function waitForRun(studio, id, status) {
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
  ]) {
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
  const bothCompiling = Promise.withResolvers();
  const releaseBuild = Promise.withResolvers();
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
    const { id } = await responses.find(response => response.status === 202).json();
    expect((await waitForRun(studio, id, 'running')).events).toEqual(['Assemble ribbon']);
    expect((await studio.get('/runs/' + id + '/viewer.html')).status).toBe(404);
    expect((await submit(studio)).status).toBe(409);
    releaseBuild.resolve();
    expect((await waitForRun(studio, id, 'completed')).viewer).toBe('/runs/' + id + '/viewer.html');
  } finally {
    releaseBuild.resolve();
  }
});
