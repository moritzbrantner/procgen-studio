import { afterEach, expect, spyOn, test } from 'bun:test';
import { mkdtemp, mkdir, readdir, rm } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareBatch, readBatch, runBatch, type BatchManifest } from '../src/batches.ts';
import { runStudio } from '../src/cli.ts';
import type { Notify, Project, WorkflowFile } from '../src/project.ts';
import { serveStudio } from '../src/server.ts';
import type { Axis } from '../src/variations.ts';

const workflow = {
  format: '@moritzbrantner/workflow-editor/document', version: 1,
  document: {
    nodes: [
      { id: 'frame', label: 'Frame', kind: 'number', data: { value: 2 }, inputs: [], outputs: [{ id: 'value' }] },
      { id: 'lantern', label: 'Lantern', kind: 'lantern', data: { panes: 1, glow: 'warm', frame: 1 },
        inputs: [{ id: 'frame' }], outputs: [] },
    ],
    edges: [{ id: 'frame-to-lantern', sourceNodeId: 'frame', sourcePortId: 'value', targetNodeId: 'lantern', targetPortId: 'frame' }],
  },
};
const hosts = new Set<Bun.Server<undefined>>();
const scratch = new Set<string>();

afterEach(async () => {
  for (const host of hosts) host.stop(true);
  hosts.clear();
  await Promise.all([...scratch].map(folder => rm(folder, { recursive: true, force: true })));
  scratch.clear();
});

type Lantern = { file: WorkflowFile; panes: number; glow: string };
type LanternOptions = {
  beforeBake?: (lantern: Pick<Lantern, 'panes' | 'glow'> & { signal: AbortSignal }) => unknown;
  supportsCancellation?: boolean;
};
type Studio = ReturnType<typeof listen>;

function lanternProject(out: string, { beforeBake, supportsCancellation }: LanternOptions = {}) {
  const runDirectory = (id: string) => join(out, 'runs', id);
  return {
    out, supportsCancellation, maxDocumentBytes: 8192, workflow: join(out, 'lantern.workflow.json'),
    author: () => '<main>Lantern editor</main>',
    async compile(source: string): Promise<Lantern> {
      const file = JSON.parse(source);
      const { panes, glow } = file.document.nodes.find((node: { id: string }) => node.id === 'lantern').data;
      if (![1, 2, 3].includes(panes)) throw new Error('A lantern has 1–3 panes');
      if (!['warm', 'cold'].includes(glow)) throw new Error('Choose a warm or cold glow');
      return { file, panes, glow };
    },
    async bake({ file, panes, glow }: Lantern, id: string, emit: Notify, { signal }: { signal: AbortSignal }) {
      emit('Glaze ' + panes + ' panes');
      await beforeBake?.({ panes, glow, signal });
      const run = runDirectory(id);
      await mkdir(run, { recursive: true });
      await Promise.all([
        Bun.write(join(run, 'workflow.json'), JSON.stringify(file)),
        Bun.write(join(run, 'viewer.html'), '<main>Lantern ' + panes + ' ' + glow + '</main>'),
        Bun.write(join(run, 'receipt.json'), JSON.stringify({ panes, glow })),
      ]);
      return run;
    },
    async completed(id: string) {
      const receipt = Bun.file(join(runDirectory(id), 'receipt.json'));
      if (!await receipt.exists()) return undefined;
      return { status: 'succeeded', events: [], viewer: '/runs/' + id + '/viewer.html', receipt: '/runs/' + id + '/receipt.json' };
    },
    async metrics(id: string) {
      const { panes, glow }: Lantern = await Bun.file(join(runDirectory(id), 'receipt.json')).json();
      return { Panes: panes, 'Glass area (m²)': panes * 0.25, Glow: glow };
    },
  } satisfies Project<Lantern>;
}

async function start(options?: LanternOptions) {
  const out = await mkdtemp(join(tmpdir(), 'procgen-lantern-'));
  scratch.add(out);
  return listen(lanternProject(out, options));
}

function listen(project: ReturnType<typeof lanternProject>) {
  // The host only hands its graph to `author`, so the fixture leaves out the port types a saved one has.
  const host = serveStudio(project, workflow as unknown as WorkflowFile, 0);
  hosts.add(host);
  return { host, project, get: (path: string, init?: RequestInit) => fetch(new URL(path, host.url), init) };
}

const post = (studio: Studio, body: unknown, headers: Record<string, string> = { 'Content-Type': 'application/json' }) =>
  studio.get('/api/batches', { method: 'POST', headers, body: JSON.stringify(body) });

async function waitForBatch(studio: Studio, id: string, status = 'completed') {
  const deadline = Date.now() + 3000;
  let batch: BatchManifest & { events: string[] };
  do {
    batch = await (await studio.get('/api/batches/' + id)).json();
    if (batch.status === status) return batch;
    await Bun.sleep(5);
  } while (Date.now() < deadline);
  throw new Error('Expected ' + status + ', received ' + batch.status);
}

test('bakes every combination as ordinary runs and compares them after a restart', async () => {
  const studio = await start();
  const response = await post(studio, { workflow, axes: [{ key: 'lantern.panes', values: '1..3' }, { key: 'lantern.glow', values: 'warm, cold' }] });
  expect(response.status).toBe(202);
  const { id, count, compare } = await response.json();
  expect(count).toBe(6);
  const batch = await waitForBatch(studio, id);
  expect(batch.variations.map(entry => [entry.values['lantern.panes'], entry.values['lantern.glow'], entry.status])).toEqual([
    [1, 'warm', 'succeeded'], [1, 'cold', 'succeeded'], [2, 'warm', 'succeeded'],
    [2, 'cold', 'succeeded'], [3, 'warm', 'succeeded'], [3, 'cold', 'succeeded'],
  ]);
  expect(batch.variations[3]).toMatchObject({ label: 'panes 2 · glow cold', metrics: { Panes: 2, 'Glass area (m²)': 0.5, Glow: 'cold' } });
  expect(batch.events).toContain('[panes 2 · glow cold] Glaze 2 panes');
  // Each variation is an ordinary run with its own edited workflow and products.
  const run = batch.variations[3]!.runId;
  expect(await (await studio.get(batch.variations[3]!.viewer!)).text()).toBe('<main>Lantern 2 cold</main>');
  const saved = await (await studio.get('/runs/' + run + '/workflow.json')).json();
  expect(saved.document.nodes[1].data).toEqual({ panes: 2, glow: 'cold', frame: 1 });
  expect((await readdir(join(studio.project.out, 'runs'))).length).toBe(6);

  const page = await studio.get(compare);
  expect(page.headers.get('Content-Type')).toContain('text/html');
  const html = await page.text();
  expect(html).toContain('Compare variations');
  expect(html).toContain('panes 2 · glow cold');

  studio.host.stop(true);
  hosts.delete(studio.host);
  const restarted = listen(lanternProject(studio.project.out));
  const restored = await (await restarted.get('/api/batches/' + id)).json();
  expect(restored.status).toBe('completed');
  expect(restored.variations).toEqual(batch.variations);
  expect((await restarted.get(compare)).status).toBe(200);
});

test('records a failed variation and bakes the others', async () => {
  const studio = await start({ beforeBake({ panes }) { if (panes === 2) throw new Error('The second pane cracked'); } });
  const { id } = await (await post(studio, { workflow, axes: [{ key: 'lantern.panes', values: '1, 2, 3' }] })).json();
  const batch = await waitForBatch(studio, id);
  expect(batch.variations.map(entry => entry.status)).toEqual(['succeeded', 'failed', 'succeeded']);
  expect(batch.variations[1]!.error).toBe('The second pane cracked');
});

test('keeps a variation that baked when its metrics cannot be read', async () => {
  const out = await mkdtemp(join(tmpdir(), 'procgen-lantern-'));
  scratch.add(out);
  const project = lanternProject(out);
  const metrics = project.metrics;
  project.metrics = async id => {
    const values = await metrics(id);
    if (values.Panes === 1) throw new Error('No pane survey');
    return values.Panes === 2 ? { ...values, Broken: Number.NaN } : values;
  };
  const studio = listen(project);
  const { id } = await (await post(studio, { workflow, axes: [{ key: 'lantern.panes', values: '1, 2, 3' }] })).json();
  const batch = await waitForBatch(studio, id);
  expect(batch.variations.map(entry => [entry.status, entry.metricsError])).toEqual([
    ['succeeded', 'No pane survey'], ['succeeded', 'Metric Broken must be a finite number, a short string or a boolean'], ['succeeded', undefined],
  ]);
  expect(batch.variations[2]!.metrics!.Panes).toBe(3);
});

test('rejects the whole request before baking when any variation is invalid', async () => {
  const studio = await start();
  const refuse = async (axes: Axis[], message: string) => {
    const response = await post(studio, { workflow, axes });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe(message);
  };
  await refuse([{ key: 'lantern.panes', values: '1..3' }, { key: 'frame.value', values: '1, 2, 3, 4, 5, 6' }],
    'These values give 18 variations; the limit is 16');
  await refuse([{ key: 'lantern.panes', values: '2, 4' }], 'panes 4: A lantern has 1–3 panes');
  await refuse([{ key: 'lantern.frame', values: '1, 2' }], 'Lantern → frame is connected from Frame. Vary that node\'s setting instead.');
  await refuse([{ key: 'lantern.panes', values: '1, 2' }].map(axis => ({ ...axis, values: '' })), 'Lantern → panes: give at least one value');
  expect((await post(studio, { workflow, axes: [{ key: 'lantern.panes', values: '1,2' }], concurrency: 2 })).status).toBe(400);
  expect((await post(studio, { workflow, axes: [] }, { 'Content-Type': 'application/json', Origin: 'https://foreign.example' })).status).toBe(403);
  expect((await post(studio, { workflow, axes: [] }, { 'Content-Type': 'text/plain' })).status).toBe(415);
  const padded = structuredClone(workflow);
  (padded.document.nodes[1]!.data as Record<string, unknown>).note ='x'.repeat(studio.project.maxDocumentBytes);
  expect((await post(studio, { workflow: padded, axes: [{ key: 'lantern.panes', values: '1,2' }] })).status).toBe(413);
  expect(await readdir(studio.project.out)).toEqual([]);
  expect((await studio.get('/studio/compare?batch=' + crypto.randomUUID())).status).toBe(404);
  expect((await studio.get('/studio/compare?batch=../runs')).status).toBe(400);
});

test('holds the single build slot and stops the remaining variations when cancelled', async () => {
  const release = Promise.withResolvers<void>();
  const studio = await start({ supportsCancellation: true, beforeBake: ({ signal }) => new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    release.promise.then(resolve);
  }) });
  const { id } = await (await post(studio, { workflow, axes: [{ key: 'lantern.panes', values: '1, 2, 3' }] })).json();
  await waitForBatch(studio, id, 'running');
  const single = await studio.get('/api/runs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(workflow) });
  expect(single.status).toBe(409);
  expect((await post(studio, { workflow, axes: [{ key: 'lantern.panes', values: '1,2' }] })).status).toBe(409);
  expect((await studio.get('/api/batches/' + id, { method: 'DELETE', headers: { Origin: 'https://foreign.example' } })).status).toBe(403);
  expect((await studio.get('/api/batches/' + id, { method: 'DELETE' })).status).toBe(202);
  const batch = await waitForBatch(studio, id, 'cancelled');
  expect(batch.variations.map(entry => entry.status)).toEqual(['cancelled', 'cancelled', 'cancelled']);
  expect((await studio.get('/api/batches/' + id, { method: 'DELETE' })).status).toBe(409);
  release.resolve();
  const next = await (await post(studio, { workflow, axes: [{ key: 'lantern.panes', values: '1,2' }] })).json();
  expect((await waitForBatch(studio, next.id)).variations.every(entry => entry.status === 'succeeded')).toBe(true);
});

async function scratchProject(options?: LanternOptions) {
  const out = await mkdtemp(join(tmpdir(), 'procgen-lantern-'));
  scratch.add(out);
  return lanternProject(out, options);
}

test('publishes each batch state only after it is saved, so a restart never goes back', async () => {
  const project = await scratchProject();
  const prepared = await prepareBatch(project, workflow, [{ key: 'lantern.panes', values: '1, 2' }]);
  const id = crypto.randomUUID();
  const file = join(project.out, 'batches', id + '.json');
  const statuses = (manifest: BatchManifest) => manifest && [manifest.status, ...manifest.variations.map(entry => entry.status)];
  const states: [shown: string[], saved: string[] | undefined][] = [];
  const final = await runBatch(project, prepared, { id, onChange: manifest => {
    // Read synchronously: what a restarted host would find at this instant, beside what clients are shown.
    states.push([statuses(manifest), existsSync(file) ? statuses(JSON.parse(readFileSync(file, 'utf8'))) : undefined]);
  } });
  expect(final.status).toBe('completed');
  // The initial state is shown before anything is saved; every later state is already on disk when shown.
  expect(states[0]).toEqual([['running', 'pending', 'pending'], undefined]);
  for (const [shown, saved] of states.slice(1)) expect(saved).toEqual(shown);
  expect(states.at(-1)![0]).toEqual(['completed', 'succeeded', 'succeeded']);
  expect((await readBatch(project.out, id))!.status).toBe('completed');
});

test('does not start a variation whose cancellation arrived while its state was being saved', async () => {
  const baked: number[] = [];
  const project = await scratchProject({ beforeBake: ({ panes }) => { baked.push(panes); } });
  const prepared = await prepareBatch(project, workflow, [{ key: 'lantern.panes', values: '1, 2, 3' }]);
  const controller = new AbortController();
  const final = await runBatch(project, prepared, { id: crypto.randomUUID(), signal: controller.signal, onChange: manifest => {
    // Cancel at the moment the first variation is recorded as running, before its bake begins.
    if (manifest.variations[0]!.status === 'running') controller.abort(new Error('Variations cancelled'));
  } });
  expect(baked).toEqual([]);
  expect(final.status).toBe('cancelled');
  expect(final.variations.map(entry => entry.status)).toEqual(['cancelled', 'cancelled', 'cancelled']);
});

test('reports a batch left running by a stopped host as interrupted', async () => {
  const studio = await start();
  const id = crypto.randomUUID();
  await Bun.write(join(studio.project.out, 'batches', id + '.json'), JSON.stringify({ id, status: 'running', axes: [],
    variations: [{ label: 'panes 1', values: {}, status: 'succeeded' }, { label: 'panes 2', values: {}, status: 'running' },
      { label: 'panes 3', values: {}, status: 'pending' }] }));
  const batch: BatchManifest = await (await studio.get('/api/batches/' + id)).json();
  expect(batch.status).toBe('interrupted');
  expect(batch.variations.map(entry => entry.status)).toEqual(['succeeded', 'interrupted', 'interrupted']);
});

test('the CLI bakes variations headlessly and lists each run', async () => {
  const out = await mkdtemp(join(tmpdir(), 'procgen-lantern-cli-'));
  scratch.add(out);
  const adapter = join(out, 'lantern.ts');
  await Bun.write(join(out, 'lantern.workflow.json'), JSON.stringify(workflow));
  await Bun.write(adapter, `import { lanternProject } from ${JSON.stringify(join(import.meta.dir, 'batches.test.ts'))};\n` +
    'export const openProject = values => lanternProject(values.out);\n');
  const printed: string[] = [];
  const log = spyOn(console, 'log').mockImplementation(line => printed.push(line));
  const error = spyOn(console, 'error').mockImplementation(() => {});
  try {
    await runStudio(['bake', '--project', adapter, '--out', out, '--workflow', join(out, 'lantern.workflow.json'),
      '--vary', 'lantern.panes=1,3', '--vary', 'lantern.glow=warm,cold']);
    await expect(runStudio(['editor', '--project', adapter, '--out', out, '--vary', 'lantern.panes=1,2'])).rejects.toThrow('--vary applies only to bake');
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
  expect(printed.map(line => line.split('\t').slice(0, 2).join(' '))).toEqual([
    'succeeded lantern.panes=1 lantern.glow=warm', 'succeeded lantern.panes=1 lantern.glow=cold',
    'succeeded lantern.panes=3 lantern.glow=warm', 'succeeded lantern.panes=3 lantern.glow=cold',
  ]);
  expect((await readdir(join(out, 'batches'))).filter(name => name.endsWith('.json'))).toHaveLength(1);
});

export { lanternProject };
