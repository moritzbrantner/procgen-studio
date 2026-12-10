import { test, expect } from 'bun:test';
import { createHash } from 'node:crypto';
import { unzipSync } from 'fflate';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openProject } from './project.mjs';

const editor = resolve(process.env.WORKFLOW_EDITOR_TEST_DIR ?? '../workflow-editor');
const runner = resolve(process.env.WORKFLOW_RUNNER_TEST_DIR ?? '../workflow-runner');
const assets = process.env.OUTPOST_ASSET_TOOLING;

test.skipIf(!assets)('executes two real Outpost plans and rejects a disconnected graph', async () => {
  const out = await mkdtemp(join(tmpdir(), 'procgen-outpost-'));
  try {
    const project = await openProject({ out, 'workflow-editor': editor, 'workflow-runner': runner, 'asset-tooling': resolve(assets) }, resolve(import.meta.dir, '../..'));
    const original = JSON.parse(await readFile(join(import.meta.dir, 'plan.workflow.json'), 'utf8'));
    const changed = structuredClone(original);
    Object.assign(changed.document.nodes.find(node => node.kind === 'outpost.house').data,
      { family: 'gable-house', entry: 'recessed', flooring: 'planks' });
    const broken = structuredClone(original);
    broken.document.edges[0].targetPortId = 'wrong';
    expect(() => project.compile(JSON.stringify(broken))).toThrow(/connect/i);
    const first = await project.bake(project.compile(JSON.stringify(original)), crypto.randomUUID());
    const second = await project.bake(project.compile(JSON.stringify(changed)), crypto.randomUUID());
    const a = JSON.parse(await readFile(join(first, 'plan.json'), 'utf8'));
    const b = JSON.parse(await readFile(join(second, 'plan.json'), 'utf8'));
    expect(a.plan.entry).toBeUndefined();
    expect(a.plan.floor).toBeUndefined();
    expect(b.plan.entry.depth).toBe(1);
    expect(b.plan.floor.tiles.length).toBeGreaterThan(0);
    expect(b.plan.footprint).not.toEqual(a.plan.footprint);
    expect(await readFile(join(second, 'explore.html'), 'utf8')).toContain('recessed entry · planks floor');
    const outcome = await project.completed(second.split('/').at(-1));
    expect(outcome.assetOutputs[0].archive).toEndWith('/plan.json');
  } finally { await rm(out, { recursive: true, force: true }); }
});

test('the shipped graph compiles to a model workflow and rejects duplicate wires', async () => {
  const project = await openProject({ 'workflow-editor': editor, 'workflow-runner': runner }, resolve(import.meta.dir, '../..'));
  const original = JSON.parse(await readFile(project.workflow, 'utf8'));
  expect(project.compile(JSON.stringify(original)).file.document.nodes.some(node => node.kind === 'outpost.model')).toBe(true);
  const duplicate = { ...original.document.edges[0], id: 'duplicate' };
  original.document.edges.push(duplicate);
  expect(() => project.compile(JSON.stringify(original))).toThrow(/already connected|duplicate/i);
});

test.skipIf(!assets || !process.env.OUTPOST_MODEL_TEST)('bakes and replays a textured house from the shipped graph', async () => {
  const out = await mkdtemp(join(tmpdir(), 'procgen-outpost-model-'));
  try {
    const project = await openProject({ out, 'workflow-editor': editor, 'workflow-runner': runner, 'asset-tooling': resolve(assets) }, resolve(import.meta.dir, '../..'));
    const graph = project.compile(await readFile(project.workflow, 'utf8'));
    const first = await project.bake(graph, crypto.randomUUID());
    const zip = unzipSync(await readFile(join(first, 'house-project.zip')));
    const model = Buffer.from(zip['house.glb']);
    const doc = JSON.parse(model.subarray(20, 20 + model.readUInt32LE(12)).toString());
    expect(doc.images.length).toBeGreaterThan(0);
    expect(doc.images.every(image => image.bufferView !== undefined)).toBe(true);
    const plan = JSON.parse(Buffer.from(zip['plan.json'])).plan;
    expect(plan.porch.supports.length).toBe(2);
    expect(plan.floor.tiles.length).toBeGreaterThan(0);
    expect(Buffer.from(zip['explore.html']).toString()).toContain(model.toString('base64'));
    const saved = project.compile(Buffer.from(zip['workflow.json']).toString());
    const repeated = await project.bake(saved, crypto.randomUUID());
    const receipt = JSON.parse(await readFile(join(repeated, 'workflow.receipt.json')));
    expect(receipt.model.sha256).toBe(createHash('sha256').update(model).digest('hex'));
    expect(await readFile(join(repeated, 'house.glb'))).toEqual(model);
    expect(receipt.model.executed).toEqual([]);
    expect(receipt.model.reused.length).toBeGreaterThan(0);
  } finally { await rm(out, { recursive: true, force: true }); }
}, 240_000);
