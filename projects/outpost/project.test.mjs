import { test, expect } from 'bun:test';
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
    const original = JSON.parse(await readFile(project.workflow, 'utf8'));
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
