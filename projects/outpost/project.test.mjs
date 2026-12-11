import { test, expect } from 'bun:test';
import { createHash } from 'node:crypto';
import { unzipSync } from 'fflate';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openProject } from './project.mjs';

const editor = resolve(process.env.WORKFLOW_EDITOR_TEST_DIR ?? '../workflow-editor');
const runner = resolve(process.env.WORKFLOW_RUNNER_TEST_DIR ?? '../workflow-runner');
const assets = process.env.OUTPOST_ASSET_TOOLING;

// Setting OUTPOST_ASSET_TOOLING asks for the real producer tests, so missing prerequisites fail the file instead of skipping.
if (assets) {
  const missing = [
    [join(resolve(assets), 'scripts/build-outpost-house.ts'), 'Asset Tooling with the Outpost planner (OUTPOST_ASSET_TOOLING)'],
    [join(editor, 'dist/persistence.js'), 'a built Workflow Editor (WORKFLOW_EDITOR_TEST_DIR)'],
    [join(runner, 'dist/index.js'), 'a built Workflow Runner (WORKFLOW_RUNNER_TEST_DIR)'],
  ].filter(([path]) => !existsSync(path)).map(([path, what]) => `${what}: ${path} is missing`);
  if (missing.length) throw new Error('Outpost integration prerequisites are missing:\n- ' + missing.join('\n- '));
}

/** JSON paths at which two parsed documents differ; an empty list means they are structurally identical. */
function differences(a, b, path = '') {
  if (Object.is(a, b)) return [];
  if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap(key => differences(a[key], b[key], path ? `${path}.${key}` : key));
  }
  return [path];
}

/** The shipped house graph (long house, recessed entry, plank floor, slate, side porch, layout seed) ending at the plan preview. */
function planOnly(shipped, layoutSeed) {
  const file = structuredClone(shipped);
  Object.assign(file.document.nodes.find(node => node.kind === 'outpost.model'), { id: 'preview', kind: 'outpost.preview', label: 'Preview the plan' });
  Object.assign(file.document.edges.find(edge => edge.targetNodeId === 'model'), { id: 'house-to-preview', targetNodeId: 'preview' });
  file.document.nodes.find(node => node.kind === 'outpost.layout').data.layoutSeed = layoutSeed;
  return file;
}

async function readRun(dir) {
  const text = name => readFile(join(dir, name), 'utf8');
  const [recipe, plan, receipt] = await Promise.all(['recipe.json', 'plan.json', 'workflow.receipt.json'].map(text));
  return { dir, recipeText: recipe, planText: plan, recipe: JSON.parse(recipe), plan: JSON.parse(plan), receipt: JSON.parse(receipt) };
}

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

test.skipIf(!assets)('replays one saved plan-only house to the same recipe and wrapped plan under distinct run IDs', async () => {
  const out = await mkdtemp(join(tmpdir(), 'procgen-outpost-replay-'));
  try {
    const project = await openProject({ out, 'workflow-editor': editor, 'workflow-runner': runner, 'asset-tooling': resolve(assets) }, resolve(import.meta.dir, '../..'));
    const shipped = JSON.parse(await readFile(project.workflow, 'utf8'));
    const saved = join(out, 'replay.workflow.json');
    await writeFile(saved, JSON.stringify(planOnly(shipped, 7), null, 2));
    const ids = [crypto.randomUUID(), crypto.randomUUID()];
    expect(ids[0]).not.toBe(ids[1]);
    const runs = [];
    for (const id of ids) runs.push(await readRun(await project.bake(project.compile(await readFile(saved, 'utf8')), id)));
    const [a, b] = runs;
    for (const [index, run] of runs.entries()) {
      expect(run.dir).toBe(join(out, 'runs', ids[index]));
      expect(existsSync(join(run.dir, 'recipe.json')) && existsSync(join(run.dir, 'plan.json'))).toBe(true);
      expect(existsSync(join(run.dir, 'house.glb'))).toBe(false);
      expect(run.receipt.evidence.runId).toBe(ids[index]);
      // Neither run ID appears in the semantic artifacts, so nothing in them needs normalizing.
      for (const id of ids) expect(run.recipeText + run.planText).not.toContain(id);
    }

    expect(a.recipe).toEqual({ variant: 'long-house',
      set: { entryProfile: 'recessed', flooring: 'planks', partition: null, roof: 'slate', attachment: 'side-porch' }, seeds: { layout: 7 } });
    const plan = a.plan.plan;
    expect(plan.entry.depth).toBe(1);
    expect(plan.footprint.enclosedOutline.length).toBeGreaterThan(4);
    expect(plan.floor.material).toBe('planks');
    expect(plan.floor.tiles.length).toBeGreaterThan(0);
    expect(plan.foundations.length).toBeGreaterThan(0);
    expect(plan.steps.length).toBeGreaterThan(0);
    expect(plan.porch.supports.length).toBe(2);
    expect(plan.items.some(item => item.key === 'outpost.kit.wall')).toBe(true);

    // Full structural equality of the canonical recipe and the wrapped plan (plan, roof, roofParts); no field is excluded.
    expect(differences(a.recipe, b.recipe)).toEqual([]);
    expect(differences(a.plan, b.plan)).toEqual([]);
    // The run receipts differ only in the run ID, the one non-semantic field a replay may change.
    expect(differences(a.receipt, b.receipt)).toEqual(['evidence.runId']);

    // Negative controls on in-memory copies of the second plan: the same comparison names each changed field.
    const wall = b.plan.plan.items.findIndex(item => item.key === 'outpost.kit.wall');
    const movedWall = structuredClone(b.plan);
    movedWall.plan.items[wall].translation[0] += 0.5;
    expect(differences(a.plan, movedWall)).toEqual([`plan.items.${wall}.translation.0`]);
    const turnedWall = structuredClone(b.plan);
    turnedWall.plan.items[wall].yawDegrees += 90;
    expect(differences(a.plan, turnedWall)).toEqual([`plan.items.${wall}.yawDegrees`]);
    const movedTile = structuredClone(b.plan);
    movedTile.plan.floor.tiles[0].translation[2] += 1;
    expect(differences(a.plan, movedTile)).toEqual(['plan.floor.tiles.0.translation.2']);
    const duplicateTile = structuredClone(b.plan);
    duplicateTile.plan.floor.tiles[1] = structuredClone(duplicateTile.plan.floor.tiles[0]);
    expect(differences(a.plan, duplicateTile).length).toBeGreaterThan(0);
    expect(differences(a.plan, b.plan)).toEqual([]);

    // A different layout seed is a real input change: it moves windows and nothing else.
    const reseeded = await readRun(await project.bake(project.compile(JSON.stringify(planOnly(shipped, 8))), crypto.randomUUID()));
    expect(differences(a.recipe, reseeded.recipe)).toEqual(['seeds.layout']);
    const moved = differences(a.plan, reseeded.plan);
    expect(moved.length).toBeGreaterThan(0);
    expect(moved.every(path => /^plan\.(elevations|items)\./.test(path))).toBe(true);
  } finally { await rm(out, { recursive: true, force: true }); }
}, 60_000);

const backLine = plan => Math.min(...plan.footprint.enclosedOutline.map(([, z]) => z));

/** The back wall's windows as placed in the plan: wall-window items on the footprint's back line (its least z), ordered along it, with the authored elevation. */
function backWall(plan) {
  const windows = plan.items.filter(item => item.key === 'outpost.kit.wall-window' && item.translation[2] === backLine(plan))
    .map(item => ({ translation: item.translation, yawDegrees: item.yawDegrees }))
    .sort((a, b) => a.translation[0] - b.translation[0]);
  return { windows, elevation: plan.elevations.back };
}

/** Distinct back-wall arrangements among the plans, judged by window positions and elevation rather than any seed, key or hash. */
function backWallArrangements(plans) {
  const distinct = [];
  for (const arrangement of plans.map(backWall)) {
    if (!distinct.some(seen => differences(seen, arrangement).length === 0)) distinct.push(arrangement);
  }
  return distinct;
}

function expectDiverseBackWalls(plans) {
  expect(backWallArrangements(plans).length).toBeGreaterThanOrEqual(2);
}

test.skipIf(!assets)('the layout seed rearranges the long house\'s three counted back windows and nothing else', async () => {
  const out = await mkdtemp(join(tmpdir(), 'procgen-outpost-seeds-'));
  try {
    const project = await openProject({ out, 'workflow-editor': editor, 'workflow-runner': runner, 'asset-tooling': resolve(assets) }, resolve(import.meta.dir, '../..'));
    const shipped = JSON.parse(await readFile(project.workflow, 'utf8'));
    const seeds = [0, 7, 8, 2147483647];
    const bake = async seed => readRun(await project.bake(project.compile(JSON.stringify(planOnly(shipped, seed))), crypto.randomUUID()));
    const runs = [];
    for (const seed of seeds) runs.push(await bake(seed));
    const plans = runs.map(run => run.plan.plan);

    for (const [index, run] of runs.entries()) {
      // Same family, entrance, floor, roof and attachment in every request; only the layout seed changes.
      expect(run.recipe).toEqual({ variant: 'long-house',
        set: { entryProfile: 'recessed', flooring: 'planks', partition: null, roof: 'slate', attachment: 'side-porch' }, seeds: { layout: seeds[index] } });
      const back = backWall(plans[index]);
      expect(back.windows.length).toBe(3);
      expect(back.elevation.filter(module => module === 'wall-window').length).toBe(3);
      expect(back.windows.every(window => window.yawDegrees === -180)).toBe(true);
    }
    console.log('Outpost back windows (x along the back wall) by layout seed:',
      Object.fromEntries(seeds.map((seed, index) => [seed, backWall(plans[index]).windows.map(window => window.translation[0])])));

    expectDiverseBackWalls(plans);

    // The explicitly authored walls, entrance, footprint and chimney match the first run's exactly.
    const first = plans[0];
    // Every placed item off the back line (front, gables, entrance, porch, chimney, roof) is unchanged too.
    const offBack = plan => plan.items.filter(item => item.translation[2] !== backLine(plan));
    for (const plan of plans.slice(1)) {
      for (const side of ['front', 'left', 'right']) expect(differences(first.elevations[side], plan.elevations[side])).toEqual([]);
      for (const field of ['entry', 'doorway', 'footprint', 'chimney']) expect(differences(first[field], plan[field])).toEqual([]);
      expect(differences(offBack(first), offBack(plan))).toEqual([]);
    }
    for (const run of runs.slice(1)) {
      expect(differences(runs[0].plan, run.plan).every(path => /^plan\.(elevations\.back|items)\./.test(path))).toBe(true);
    }

    // The same seed again gives the same structure.
    const repeated = await bake(seeds[0]);
    expect(differences(runs[0].recipe, repeated.recipe)).toEqual([]);
    expect(differences(runs[0].plan, repeated.plan)).toEqual([]);

    // Negative control: four in-memory copies of the first plan stand in for the four seeds; they are one arrangement and fail the diversity check.
    const copies = seeds.map(() => structuredClone(first));
    expect(backWallArrangements(copies).length).toBe(1);
    expect(() => expectDiverseBackWalls(copies)).toThrow();
  } finally { await rm(out, { recursive: true, force: true }); }
}, 120_000);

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
