// The Geometry project's preview without a producer: which nodes a preview takes, in which order, and which of them
// it runs again. The producer here is a stand-in that writes files from the request it is given, so a node's output
// changes exactly when its values or the content of its inputs change. test/preview.integration.ts checks the same
// counts, and the bytes, against the real producer.
import { afterEach, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGeometryCatalog, isFileSocket, outputStem } from './catalog.ts';
import type { CheckedGroup, GeometryRequest, Listing, PreviewSession, ProducedOutputs } from './contract.ts';
import { createGeometryPreview, dependencyOrder, phaseText } from './preview.ts';
import type { SavedFile } from '../../test/graph.ts';

const listing: Listing = await Bun.file(new URL('./listing-fixture.json', import.meta.url)).json();
const saved: SavedFile = await Bun.file(new URL('./workflow.json', import.meta.url)).json();
const catalog = createGeometryCatalog(listing);
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const scratch = new Set<string>();
afterEach(async () => {
  await Promise.all([...scratch].map(folder => rm(folder, { recursive: true, force: true })));
  scratch.clear();
});

/** A preview over a producer that records each request and writes outputs made from it. `ignored` values leave the output alone. */
async function open({ ignored = [] }: { ignored?: string[] } = {}) {
  const out = await mkdtemp(join(tmpdir(), 'geometry-preview-'));
  scratch.add(out);
  const root = join(out, 'previews');
  const runs: GeometryRequest[] = [], sources = { runner: 'r'.repeat(64), interchange: 'i'.repeat(64), families: { starter: 's'.repeat(64) } };
  const groups = new Map(catalog.groups.map(group => [group.kind, group]));
  const producer = {
    check: (group: CheckedGroup, request: GeometryRequest) => ({ values: Object.fromEntries(group.inputs.filter(socket => !isFileSocket(socket))
      .map(socket => [socket.name, request.values[socket.name] ?? socket.default])) }),
    parseSidecar: (value: unknown) => value,
    sources: async () => sources,
    preview: (): PreviewSession => ({
      async run(request, { outputDirectory, onPhase }) {
        runs.push(request);
        onPhase!({ phase: 'running', group: request.group, family: 'starter' });
        const group = catalog.groups.find(item => item.name === request.group)!;
        const inputs: Record<string, string | null> = {};
        for (const [socket, files] of Object.entries(request.geometry)) inputs[socket] = files && sha256(await readFile(files.glb));
        const made = JSON.stringify([request.group, Object.entries(request.values).filter(([name]) => !ignored.includes(name)), inputs]);
        await mkdir(outputDirectory, { recursive: true });
        const outputs: ProducedOutputs = {};
        for (const socket of group.outputs) {
          const glb = join(outputDirectory, outputStem(socket.name) + '.glb'), sidecar = join(outputDirectory, outputStem(socket.name) + '.geometry.json');
          const document = { schema: 'geometry-nodes-sidecar-v2', mesh: { points: made.length, triangles: 1 }, instances: null, pointCloud: null, curves: null };
          await Bun.write(glb, `${socket.name}:${made}`);
          await Bun.write(sidecar, JSON.stringify(document));
          outputs[socket.name] = { glb: { path: glb, sha256: sha256(await readFile(glb)) }, sidecar: { path: sidecar, sha256: sha256(await readFile(sidecar)) }, summary: {} } as ProducedOutputs[string];
        }
        return { preview: true, built: false, buildSeconds: 0, timing: {}, outputs };
      },
      close: async () => {},
    }),
  } as unknown as Parameters<typeof createGeometryPreview>[0]['producer'];
  const previewer = createGeometryPreview({
    producer, groups, templates: new Map(catalog.templates.map(template => [template.kind, template])),
    listed: new Map(listing.groups.map(group => [group.name, group])), blenderVersion: catalog.blenderVersion,
    restore: text => ({ document: JSON.parse(text).document }), checkNode: () => {}, root, cache: join(out, 'cache'),
    fixtures: new URL('./fixtures', import.meta.url).pathname,
  });
  const file = structuredClone(saved);
  const node = (id: string) => file.document.nodes.find(item => item.id === id)!;
  /** Previews `id` and says which groups ran for it. */
  const show = async (id: string, options?: Parameters<typeof previewer.preview>[2]) => {
    const before = runs.length;
    const result = await previewer.preview(JSON.stringify(file), id, options);
    return { result, ran: runs.slice(before).map(request => request.group) };
  };
  return { show, node, file, runs, sources, root, out };
}

test('a preview takes the node and what it reads, each after the nodes it reads from', () => {
  const ids = (id: string) => dependencyOrder(saved.document, id).map(node => node.id);
  expect(ids('spiral')).toEqual(['spiral']);
  expect(ids('tube')).toEqual(['spiral', 'tube']);
  expect(ids('cut')).toEqual(['spiral', 'tube', 'cutter', 'cut']);
  const all = ids('blocks');
  expect([...all].sort()).toEqual(['blocks', 'cut', 'cutter', 'scatter', 'spiral', 'tube']);
  for (const edge of saved.document.edges) expect(all.indexOf(edge.sourceNodeId)).toBeLessThan(all.indexOf(edge.targetNodeId));
  expect(() => dependencyOrder(saved.document, 'missing')).toThrow('The graph has no node called missing');
  const circle = structuredClone(saved.document);
  circle.edges.push({ id: 'back', sourceNodeId: 'cut', sourcePortId: 'mesh', targetNodeId: 'tube', targetPortId: 'curve' });
  expect(() => dependencyOrder(circle, 'blocks')).toThrow(/The graph has a circle through/);
});

test('only the node and what it depends on run; an unchanged node is not run again', async () => {
  const { show, node, root } = await open();
  // The middle of the chain: the two groups before it and itself, nothing after it.
  const cut = await show('cut');
  expect(cut.ran).toEqual(['Spiral', 'Curve to Mesh', 'Boolean Cut']);
  expect(cut.result.steps.map(step => [step.node, step.ran])).toEqual([['spiral', 'preview'], ['tube', 'preview'], ['cutter', 'starter'], ['cut', 'preview']]);
  expect(cut.result.node).toEqual({ id: 'cut', label: 'Boolean Cut' });
  expect(cut.result.group).toBe('Boolean Cut');
  expect(cut.result.description).toBe(catalog.templates.find(template => template.label === 'Boolean Cut')!.description!);
  // The outputs are files under the preview directory, at the addresses the result gives.
  const mesh = cut.result.outputs[0]!;
  expect(mesh.socket).toBe('Mesh');
  expect(mesh.model).toMatch(/^\/previews\/[0-9a-f]{64}\/mesh\.glb$/);
  expect(await readFile(join(root, mesh.model.replace('/previews/', '')), 'utf8')).toStartWith('Mesh:["Boolean Cut"');
  expect(await readFile(join(root, mesh.sidecar!.replace('/previews/', '')), 'utf8')).toContain('geometry-nodes-sidecar-v2');

  // The whole chain: the three made already are reused, the two after them run.
  const all = await show('blocks');
  expect(all.ran).toEqual(['Scatter on Surface', 'Instance on Points']);
  expect(all.result.steps.filter(step => step.ran === 'reused').map(step => step.node)).toEqual(['spiral', 'tube', 'cut']);
  expect((await show('blocks')).ran).toEqual([]);

  // A change to the last node runs that node alone; to the first, every group; to one in the middle, it and those after.
  node('blocks').data.scale = 2;
  expect((await show('blocks')).ran).toEqual(['Instance on Points']);
  node('spiral').data.turns += 1;
  expect((await show('blocks')).ran).toEqual(['Spiral', 'Curve to Mesh', 'Boolean Cut', 'Scatter on Surface', 'Instance on Points']);
  node('cut').data.solver = !node('cut').data.solver;
  node('scatter').data.density += 1;
  expect((await show('blocks')).ran).toEqual(['Scatter on Surface', 'Instance on Points']);
  // Back at values seen before: nothing runs.
  node('scatter').data.density -= 1;
  expect((await show('blocks')).ran).toEqual([]);
  // Moving or renaming a node is no change to what it makes.
  Object.assign(node('spiral'), { x: 900, y: 400, label: 'Coil' });
  const renamed = await show('blocks');
  expect(renamed.ran).toEqual([]);
  expect(renamed.result.steps[0]).toMatchObject({ node: 'spiral', label: 'Coil', ran: 'reused' });
});

test('a node runs again when the content of its input changes, and only then', async () => {
  // This producer's Spiral ignores Resolution, so a changed Resolution gives the spiral's files the same bytes.
  const { show, node } = await open({ ignored: ['Resolution'] });
  await show('blocks');
  node('spiral').data.resolution += 8;
  expect((await show('blocks')).ran).toEqual(['Spiral']);
  node('spiral').data.turns += 1;
  expect((await show('blocks')).ran).toEqual(['Spiral', 'Curve to Mesh', 'Boolean Cut', 'Scatter on Surface', 'Instance on Points']);
});

test('an edited library module makes its groups run again', async () => {
  const { show, sources } = await open();
  await show('tube');
  expect((await show('tube')).ran).toEqual([]);
  sources.families.starter = 'e'.repeat(64);
  expect((await show('tube')).ran).toEqual(['Spiral', 'Curve to Mesh']);
});

test('a starter node and a value node are previewed without the producer', async () => {
  const { show, file, root } = await open();
  const starter = await show('cutter');
  expect(starter.ran).toEqual([]);
  expect(starter.result.steps).toEqual([{ node: 'cutter', label: 'Cutter block', group: null, ran: 'starter', seconds: 0 }]);
  expect(starter.result.outputs).toEqual([{ socket: 'Geometry', description: 'mesh (GLB)', material: false, model: '/previews/starter-cutter-block/cutter-block.glb', sidecar: null }]);
  expect((await readdir(join(root, 'starter-cutter-block')))).toEqual(['cutter-block.glb']);
  // A value wired to an input is the input's value, and the value node itself has nothing to draw.
  const template = catalog.templates.find(item => item.kind === 'geometry.value.float')!;
  file.document.nodes.push({ id: 'radius', kind: template.kind, label: 'Radius', x: 0, y: 0, data: { value: 0.4 }, inputs: [], outputs: template.outputs });
  file.document.edges.push({ id: 'radius-tube', sourceNodeId: 'radius', sourcePortId: 'value', targetNodeId: 'tube', targetPortId: 'radius' });
  const value = await show('radius');
  expect(value.ran).toEqual([]);
  expect(value.result).toMatchObject({ node: { id: 'radius', label: 'Radius' }, value: 0.4, outputs: [], steps: [] });
  const { runs } = await (async () => ({ runs: (await show('tube')).ran }))();
  expect(runs).toEqual(['Spiral', 'Curve to Mesh']);
});

test('the pane is told what the producer is doing, in words', () => {
  expect(phaseText({ phase: 'building', group: 'Town House', family: 'buildings', expectedSeconds: 32.4 }, 'Town House'))
    .toBe("Building Town House's nodes, about 32 s the first time. Later changes take a moment.");
  expect(phaseText({ phase: 'building', group: 'Town House', family: 'buildings', expectedSeconds: null }, 'Town House'))
    .toBe("Building Town House's nodes, which can take half a minute the first time. Later changes take a moment.");
  expect(phaseText({ phase: 'building', group: 'Spiral', family: 'starter', expectedSeconds: 0.02 }, 'Spiral')).toBe("Building Spiral's nodes. Later changes take a moment.");
  expect(phaseText({ phase: 'running', group: 'Spiral', family: 'starter' }, 'Coil')).toBe('Evaluating Coil');
  expect(phaseText({ phase: 'ordinary', group: 'Simplify Mesh', reason: 'Simplify Mesh is a mesh operation, which runs through its own runner: it ran as an ordinary step' }, 'Low'))
    .toBe('Low: Simplify Mesh is a mesh operation, which runs through its own runner: it ran as an ordinary step');
});
