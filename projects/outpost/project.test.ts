import { test, expect } from 'bun:test';
import { createHash } from 'node:crypto';
import { unzipSync } from 'fflate';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { openProject } from './project.ts';
import { pinnedCheckout } from '../../src/producers.ts';
import type { Vec3 } from '../../test/geometry-glb.ts';
import type { SavedFile } from '../../test/graph.ts';

type Point = [x: number, z: number];
type Placed = { key: string; translation: Vec3; yawDegrees: number; scale: Vec3; attachment?: string; entry?: string };
/** The parts of a saved plan the tests walk through. Not every house has all of them; any other field is read as it is. */
type Plan = {
  items: Placed[]; foundations: Placed[]; elevations: Record<string, string[]>;
  footprint: { width: number; depth: number; enclosedOutline?: Point[] };
  floor: { material: string; outline: Point[]; tiles: Placed[] };
  porch: { supports: Vec3[]; [field: string]: any };
  [field: string]: any;
};
type WrappedPlan = { plan: Plan; roof: string };
type Run = Awaited<ReturnType<typeof readRun>>;
type Design = { house?: { family?: string; entry?: string; flooring?: string }; roof?: string; attachment?: string };

const editor = resolve(process.env.WORKFLOW_EDITOR_TEST_DIR ?? pinnedCheckout('workflow-editor'));
const runner = resolve(process.env.WORKFLOW_RUNNER_TEST_DIR ?? pinnedCheckout('workflow-runner'));
const assets = process.env.OUTPOST_ASSET_TOOLING;

// Setting OUTPOST_ASSET_TOOLING asks for the real producer tests, so missing prerequisites fail the file instead of skipping.
if (assets) {
  const missing = [
    [join(resolve(assets), 'scripts/build-outpost-house.ts'), 'Asset Tooling with the Outpost planner (OUTPOST_ASSET_TOOLING)'],
    [join(editor, 'dist/persistence.js'), 'a built Workflow Editor (WORKFLOW_EDITOR_TEST_DIR)'],
    [join(runner, 'dist/index.js'), 'a built Workflow Runner (WORKFLOW_RUNNER_TEST_DIR)'],
  ].filter(([path]) => !existsSync(path!)).map(([path, what]) => `${what}: ${path} is missing`);
  if (missing.length) throw new Error('Outpost integration prerequisites are missing:\n- ' + missing.join('\n- '));
}

/** JSON paths at which two parsed documents differ; an empty list means they are structurally identical. */
function differences(a: any, b: any, path = ''): string[] {
  if (Object.is(a, b)) return [];
  if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap(key => differences(a[key], b[key], path ? `${path}.${key}` : key));
  }
  return [path];
}

/**
 * The shipped house graph (long house, recessed entry, plank floor, slate, side porch, layout seed) ending at the plan preview.
 * `design` optionally replaces node data: `house` ({ family, entry, flooring }), `roof` and `attachment`.
 */
function planOnly(shipped: SavedFile, layoutSeed: number, design: Design = {}) {
  const file = structuredClone(shipped);
  const node = (kind: string) => file.document.nodes.find(node => node.kind === kind)!;
  Object.assign(node('outpost.model'), { id: 'preview', kind: 'outpost.preview', label: 'Preview the plan' });
  Object.assign(file.document.edges.find(edge => edge.targetNodeId === 'model')!, { id: 'house-to-preview', targetNodeId: 'preview' });
  node('outpost.layout').data.layoutSeed = layoutSeed;
  Object.assign(node('outpost.house').data, design.house);
  if (design.roof) node('outpost.roof').data.roof = design.roof;
  if (design.attachment) node('outpost.attachment').data.attachment = design.attachment;
  return file;
}

async function readRun(dir: string) {
  const text = (name: string) => readFile(join(dir, name), 'utf8');
  const [recipe, plan, receipt] = await Promise.all(['recipe.json', 'plan.json', 'workflow.receipt.json'].map(text)) as [string, string, string];
  return { dir, recipeText: recipe, planText: plan, recipe: JSON.parse(recipe), plan: JSON.parse(plan) as WrappedPlan, receipt: JSON.parse(receipt) };
}

test.skipIf(!assets)('executes two real Outpost plans and rejects a disconnected graph', async () => {
  const out = await mkdtemp(join(tmpdir(), 'procgen-outpost-'));
  try {
    const project = await openProject({ out, 'workflow-editor': editor, 'workflow-runner': runner, 'asset-tooling': resolve(assets!) }, resolve(import.meta.dir, '../..'));
    const original: SavedFile = JSON.parse(await readFile(join(import.meta.dir, 'plan.workflow.json'), 'utf8'));
    const changed = structuredClone(original);
    Object.assign(changed.document.nodes.find(node => node.kind === 'outpost.house')!.data,
      { family: 'gable-house', entry: 'recessed', flooring: 'planks' });
    const broken = structuredClone(original);
    broken.document.edges[0]!.targetPortId = 'wrong';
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
    const outcome = await project.completed(second.split('/').at(-1)!);
    expect(outcome!.assetOutputs![0]!.archive).toEndWith('/plan.json');
  } finally { await rm(out, { recursive: true, force: true }); }
});

test.skipIf(!assets)('replays one saved plan-only house to the same recipe and wrapped plan under distinct run IDs', async () => {
  const out = await mkdtemp(join(tmpdir(), 'procgen-outpost-replay-'));
  try {
    const project = await openProject({ out, 'workflow-editor': editor, 'workflow-runner': runner, 'asset-tooling': resolve(assets!) }, resolve(import.meta.dir, '../..'));
    const shipped = JSON.parse(await readFile(project.workflow, 'utf8'));
    const saved = join(out, 'replay.workflow.json');
    await writeFile(saved, JSON.stringify(planOnly(shipped, 7), null, 2));
    const ids = [crypto.randomUUID(), crypto.randomUUID()];
    expect(ids[0]).not.toBe(ids[1]);
    const runs: Run[] = [];
    for (const id of ids) runs.push(await readRun(await project.bake(project.compile(await readFile(saved, 'utf8')), id)));
    const [a, b] = runs as [Run, Run];
    for (const [index, run] of runs.entries()) {
      expect(run.dir).toBe(join(out, 'runs', ids[index]!));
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
    expect(plan.footprint.enclosedOutline!.length).toBeGreaterThan(4);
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
    movedWall.plan.items[wall]!.translation[0] += 0.5;
    expect(differences(a.plan, movedWall)).toEqual([`plan.items.${wall}.translation.0`]);
    const turnedWall = structuredClone(b.plan);
    turnedWall.plan.items[wall]!.yawDegrees += 90;
    expect(differences(a.plan, turnedWall)).toEqual([`plan.items.${wall}.yawDegrees`]);
    const movedTile = structuredClone(b.plan);
    movedTile.plan.floor.tiles[0]!.translation[2] += 1;
    expect(differences(a.plan, movedTile)).toEqual(['plan.floor.tiles.0.translation.2']);
    const duplicateTile = structuredClone(b.plan);
    duplicateTile.plan.floor.tiles[1] = structuredClone(duplicateTile.plan.floor.tiles[0]!);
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

const backLine = (plan: Plan) => Math.min(...plan.footprint.enclosedOutline!.map(([, z]) => z));

/** The back wall's windows as placed in the plan: wall-window items on the footprint's back line (its least z), ordered along it, with the authored elevation. */
function backWall(plan: Plan) {
  const windows = plan.items.filter(item => item.key === 'outpost.kit.wall-window' && item.translation[2] === backLine(plan))
    .map(item => ({ translation: item.translation, yawDegrees: item.yawDegrees }))
    .sort((a, b) => a.translation[0] - b.translation[0]);
  return { windows, elevation: plan.elevations.back! };
}

/** Distinct back-wall arrangements among the plans, judged by window positions and elevation rather than any seed, key or hash. */
function backWallArrangements(plans: readonly Plan[]) {
  const distinct: ReturnType<typeof backWall>[] = [];
  for (const arrangement of plans.map(backWall)) {
    if (!distinct.some(seen => differences(seen, arrangement).length === 0)) distinct.push(arrangement);
  }
  return distinct;
}

function expectDiverseBackWalls(plans: readonly Plan[]) {
  expect(backWallArrangements(plans).length).toBeGreaterThanOrEqual(2);
}

test.skipIf(!assets)('the layout seed rearranges the long house\'s three counted back windows and nothing else', async () => {
  const out = await mkdtemp(join(tmpdir(), 'procgen-outpost-seeds-'));
  try {
    const project = await openProject({ out, 'workflow-editor': editor, 'workflow-runner': runner, 'asset-tooling': resolve(assets!) }, resolve(import.meta.dir, '../..'));
    const shipped = JSON.parse(await readFile(project.workflow, 'utf8'));
    const seeds = [0, 7, 8, 2147483647];
    const bake = async (seed: number) => readRun(await project.bake(project.compile(JSON.stringify(planOnly(shipped, seed))), crypto.randomUUID()));
    const runs: Run[] = [];
    for (const seed of seeds) runs.push(await bake(seed));
    const plans = runs.map(run => run.plan.plan);

    for (const [index, run] of runs.entries()) {
      // Same family, entrance, floor, roof and attachment in every request; only the layout seed changes.
      expect(run.recipe).toEqual({ variant: 'long-house',
        set: { entryProfile: 'recessed', flooring: 'planks', partition: null, roof: 'slate', attachment: 'side-porch' }, seeds: { layout: seeds[index] } });
      const back = backWall(plans[index]!);
      expect(back.windows.length).toBe(3);
      expect(back.elevation.filter(module => module === 'wall-window').length).toBe(3);
      expect(back.windows.every(window => window.yawDegrees === -180)).toBe(true);
    }
    console.log('Outpost back windows (x along the back wall) by layout seed:',
      Object.fromEntries(seeds.map((seed, index) => [seed, backWall(plans[index]!).windows.map(window => window.translation[0])])));

    expectDiverseBackWalls(plans);

    // The explicitly authored walls, entrance, footprint and chimney match the first run's exactly.
    const first = plans[0]!;
    // Every placed item off the back line (front, gables, entrance, porch, chimney, roof) is unchanged too.
    const offBack = (plan: Plan) => plan.items.filter(item => item.translation[2] !== backLine(plan));
    for (const plan of plans.slice(1)) {
      for (const side of ['front', 'left', 'right']) expect(differences(first.elevations[side], plan.elevations[side])).toEqual([]);
      for (const field of ['entry', 'doorway', 'footprint', 'chimney']) expect(differences(first[field], plan[field])).toEqual([]);
      expect(differences(offBack(first), offBack(plan))).toEqual([]);
    }
    for (const run of runs.slice(1)) {
      expect(differences(runs[0]!.plan, run.plan).every(path => /^plan\.(elevations\.back|items)\./.test(path))).toBe(true);
    }

    // The same seed again gives the same structure.
    const repeated = await bake(seeds[0]!);
    expect(differences(runs[0]!.recipe, repeated.recipe)).toEqual([]);
    expect(differences(runs[0]!.plan, repeated.plan)).toEqual([]);

    // Negative control: four in-memory copies of the first plan stand in for the four seeds; they are one arrangement and fail the diversity check.
    const copies = seeds.map(() => structuredClone(first));
    expect(backWallArrangements(copies).length).toBe(1);
    expect(() => expectDiverseBackWalls(copies)).toThrow();
  } finally { await rm(out, { recursive: true, force: true }); }
}, 120_000);

/** Area of a simple [x, z] polygon (shoelace formula). */
const polygonArea = (outline: readonly Point[]) => Math.abs(outline.reduce((sum, [x1, z1], index) => {
  const [x2, z2] = outline[(index + 1) % outline.length]!;
  return sum + x1 * z2 - x2 * z1;
}, 0)) / 2;

/** The wall enclosure's area: the traced enclosure where the plan records one (a recessed entry), otherwise the full width × depth rectangle. */
const enclosedArea = (plan: Plan) => plan.footprint.enclosedOutline ? polygonArea(plan.footprint.enclosedOutline) : plan.footprint.width * plan.footprint.depth;

/** A floor tile's covered area: local x/z bounds are −0.5…0.5 m, so its scale gives its size. */
const tileArea = (tile: Placed) => tile.scale[0] * tile.scale[2];

const designBaseline = { house: { family: 'long-house', entry: 'flush', flooring: 'earth' }, roof: 'shingle', attachment: 'none' };
const baselineRecipe = { variant: 'long-house',
  set: { entryProfile: 'flush', flooring: 'earth', partition: null, roof: 'shingle', attachment: 'none' }, seeds: { layout: 7 } };
const recipeWith = (change: { variant?: string; set?: Partial<typeof baselineRecipe.set> }) => ({ ...baselineRecipe, ...change, set: { ...baselineRecipe.set, ...change.set } });

/**
 * One exposed categorical setting each, changed alone from the baseline. `check(baseline, changed)` asserts the setting's intended effect.
 * Expected values come from the issue and Asset Tooling's published Outpost recipe contract (docs/outpost-house-recipe.md), not from the changed run.
 */
const designSettings: Record<string, { design: Design; recipe: object; path: string; check(baseline: Run, changed: Run): void }> = {
  entry: {
    design: { house: { entry: 'recessed' } }, recipe: recipeWith({ set: { entryProfile: 'recessed' } }), path: 'set.entryProfile',
    check(baseline, changed) {
      const [a, b] = [baseline.plan.plan, changed.plan.plan];
      const door = (plan: Plan) => plan.items.find(item => item.key === 'outpost.kit.wall-door')!;
      // The flush doorway stands on the 6 m deep long house's front facade (z = 3); the 2 m door module spans x ± 1.
      const [x, , facade] = door(a).translation;
      expect(a.entry).toBeUndefined();
      expect(facade).toBe(3);
      // Recessed: the threshold moves one metre in from the facade and the steps lead to it.
      expect(b.entry).toEqual({ depth: 1, facadeZ: facade, left: x - 1, right: x + 1, outerThreshold: [x, 0, facade], threshold: [x, 0, facade - 1] });
      expect(door(b).translation).toEqual([x, 0, facade - 1]);
      expect(b.steps).toEqual([{ translation: [x, 0, facade - 1], yawDegrees: 0 }]);
      // The 2 m wide, 1 m deep bay leaves the 10 × 6 m enclosure 2 m² smaller, inside the same overall footprint.
      expect(enclosedArea(a)).toBe(60);
      expect(enclosedArea(b)).toBe(58);
      expect([b.footprint.width, b.footprint.depth]).toEqual([10, 6]);
    },
  },
  floor: {
    design: { house: { flooring: 'planks' } }, recipe: recipeWith({ set: { flooring: 'planks' } }), path: 'set.flooring',
    check(baseline, changed) {
      const [a, b] = [baseline.plan.plan, changed.plan.plan];
      // Earth has no plank floor.
      expect(a.floor).toBeUndefined();
      expect(b.floor?.material).toBe('planks');
      // Planks fill the 10 × 6 m enclosure inset 0.32 m to the walls' inner faces with positive-area tiles inside it.
      expect(b.floor.outline).toEqual([[-4.68, -2.68], [4.68, -2.68], [4.68, 2.68], [-4.68, 2.68]]);
      expect(b.floor.tiles.length).toBeGreaterThan(0);
      for (const tile of b.floor.tiles) {
        expect(tileArea(tile)).toBeGreaterThan(0);
        expect(Math.abs(tile.translation[0]) + tile.scale[0] / 2).toBeLessThanOrEqual(4.68 + 1e-9);
        expect(Math.abs(tile.translation[2]) + tile.scale[2] / 2).toBeLessThanOrEqual(2.68 + 1e-9);
      }
      expect(b.floor.tiles.reduce((sum, tile) => sum + tileArea(tile), 0)).toBeCloseTo(9.36 * 5.36, 6);
      // Walls and every other placed item stay where they were; only the floor is added.
      expect(differences(a.items, b.items)).toEqual([]);
      expect(differences(baseline.plan, changed.plan)).toEqual(['plan.floor']);
    },
  },
  roof: {
    design: { roof: 'slate' }, recipe: recipeWith({ set: { roof: 'slate' } }), path: 'set.roof',
    check(baseline, changed) {
      // The wrapped plan's roofing selection changes; the plan and its roof parts are structurally identical.
      expect(baseline.plan.roof).toBe('shingle');
      expect(changed.plan.roof).toBe('slate');
      expect(differences(baseline.plan, changed.plan)).toEqual(['roof']);
    },
  },
  attachment: {
    design: { attachment: 'side-porch' }, recipe: recipeWith({ set: { attachment: 'side-porch' } }), path: 'set.attachment',
    check(baseline, changed) {
      const [a, b] = [baseline.plan.plan, changed.plan.plan];
      expect(a.porch).toBeUndefined();
      // An open porch on the side opposite the right-hand chimney, 2 m out from the rear 3.365 m of the 6 m deep side wall.
      expect(a.chimney).toBe('right');
      expect(b.porch?.side).toBe('left');
      [-7, -3, -5, -3 + 3.365].forEach((bound, index) => expect(b.porch.bounds[index]).toBeCloseTo(bound, 9));
      expect([b.porch.eaveHeight, b.porch.ridgeHeight]).toEqual([3.1, 3.58]);
      // Two supports and one porch roof (the narrow roof scaled [1, 0.25, 0.5]) are added, each marked as the attachment.
      expect(b.porch.supports).toHaveLength(2);
      const added = b.items.filter(item => item.attachment === 'side-porch');
      expect(added.map(item => item.key).sort()).toEqual(['outpost.kit.corner', 'outpost.kit.corner', 'outpost.kit.roof']);
      expect(added.find(item => item.key === 'outpost.kit.roof')!.scale).toEqual([1, 0.25, 0.5]);
      expect(added.filter(item => item.key === 'outpost.kit.corner').map(item => item.translation)).toEqual(b.porch.supports);
      // One footing pad for each support, standing under it.
      const pads = b.foundations.filter(foundation => foundation.attachment === 'side-porch');
      expect(pads).toHaveLength(2);
      const distance = ([x1, , z1]: Vec3, [x2, , z2]: Vec3) => Math.hypot(x1 - x2, z1 - z2);
      const nearest = pads.map(pad => b.porch.supports.reduce((best, support, index) =>
        distance(pad.translation, support) < distance(pad.translation, b.porch.supports[best]!) ? index : best, 0));
      expect(nearest.sort()).toEqual([0, 1]);
      pads.forEach((pad, index) => expect(distance(pad.translation, b.porch.supports[nearest[index]!]!)).toBeLessThan(0.5));
      // The entrance and the indoor enclosure are unchanged: every original item and footing keeps its transform.
      for (const field of ['entry', 'doorway', 'steps', 'chimney', 'elevations']) expect(differences(a[field], b[field])).toEqual([]);
      expect(differences(a.items, b.items.filter(item => !item.attachment))).toEqual([]);
      expect(differences(a.foundations, b.foundations.filter(foundation => !foundation.attachment))).toEqual([]);
      expect([b.footprint.width, b.footprint.depth, b.footprint.enclosedOutline]).toEqual([10, 6, undefined]);
      expect(enclosedArea(b)).toBe(60);
      expect(differences(baseline.plan, changed.plan).every(path => /^plan\.(footprint\.outline|items|foundations|porch)(\.|$)/.test(path))).toBe(true);
    },
  },
  family: {
    design: { house: { family: 'gable-house' } }, recipe: recipeWith({ variant: 'gable-house' }), path: 'variant',
    check(baseline, changed) {
      const [a, b] = [baseline.plan.plan, changed.plan.plan];
      // Long house: 10 × 6 m, eaves-front (the ridge along the front). Gable house: 6 × 9 m, gable-front (the ridge running back).
      expect([a.footprint.width, a.footprint.depth, a.roofline, a.frame.yaw]).toEqual([10, 6, 'eaves-front', 0]);
      expect([b.footprint.width, b.footprint.depth, b.roofline]).toEqual([6, 9, 'gable-front']);
      expect(Math.abs(b.frame.yaw)).toBe(90);
      expect(enclosedArea(b)).toBe(54);
      // The other connected choices still apply to the new family: flush entry, earth floor, shingle, no porch.
      for (const field of ['entry', 'floor', 'porch']) expect(b[field]).toBeUndefined();
      expect(changed.plan.roof).toBe('shingle');
    },
  },
};

/** The measured effect of one run, for the log. */
const measured = (run: Run) => {
  const plan = run.plan.plan;
  return { variant: run.recipe.variant, footprint: `${plan.footprint.width}×${plan.footprint.depth}`, roofline: plan.roofline,
    enclosedArea: enclosedArea(plan), threshold: (plan.entry?.threshold ?? plan.steps[0].translation).join(','),
    floorTiles: plan.floor?.tiles.length ?? 0, floorArea: +(plan.floor?.tiles.reduce((sum, tile) => sum + tileArea(tile), 0) ?? 0).toFixed(4),
    roof: run.plan.roof, porchSupports: plan.porch?.supports.length ?? 0,
    attachedItems: plan.items.filter(item => item.attachment).length, attachedFootings: plan.foundations.filter(item => item.attachment).length };
};

test.skipIf(!assets)('each exposed design setting, changed alone from a flush long-house baseline, has its intended plan effect', async () => {
  const out = await mkdtemp(join(tmpdir(), 'procgen-outpost-design-'));
  try {
    const project = await openProject({ out, 'workflow-editor': editor, 'workflow-runner': runner, 'asset-tooling': resolve(assets!) }, resolve(import.meta.dir, '../..'));
    const shipped = JSON.parse(await readFile(project.workflow, 'utf8'));
    const bake = async (design: Design) => readRun(await project.bake(project.compile(JSON.stringify(planOnly(shipped, 7, design))), crypto.randomUUID()));
    const baseline = await bake(designBaseline);
    expect(baseline.recipe).toEqual(baselineRecipe);
    const effects: Record<string, ReturnType<typeof measured>> = { baseline: measured(baseline) };

    for (const [name, setting] of Object.entries(designSettings)) {
      const changed = await bake({ ...designBaseline, ...setting.design, house: { ...designBaseline.house, ...setting.design.house } });
      // Exactly one input differs; the layout seed and every other choice reach the producer unchanged.
      expect(changed.recipe).toEqual(setting.recipe);
      expect(differences(baseline.recipe, changed.recipe)).toEqual([setting.path]);
      expect(changed.recipe.seeds).toEqual({ layout: 7 });
      try { setting.check(baseline, changed); } catch (error) { (error as Error).message = `${name}: ${(error as Error).message}`; throw error; }
      effects[name] = measured(changed);

      // Negative control: the unchanged baseline standing in for the changed run, as if the setting were ignored, fails the same check.
      let ignored;
      try { setting.check(baseline, baseline); } catch (error) { ignored = error; }
      expect(ignored).toBeInstanceOf(Error);
      console.log(`Outpost ${name} ignored, first failed check:`, (ignored as Error).message.split('\n').map(line => line.trim()).filter(Boolean).slice(0, 6).join(' '));
    }
    console.log('Outpost design effects (plan-only, layout seed 7):');
    console.table(effects);
  } finally { await rm(out, { recursive: true, force: true }); }
}, 120_000);

/**
 * The requested house, stated from the long house's published contract (Asset Tooling assets/recipes/outpost-house.json) rather than read from the plan:
 * 10 × 6 m with its eave to the front, and a front elevation of window, half wall and window (2 + 1 + 2 m) before the door bay, so the bay starts 5 m from the left.
 */
const oracleCase = ['--length', '10', '--span', '6', '--roofline', 'eaves-front', '--door-slot', '5', '--entry', 'recessed', '--attachment', 'none'];

/** Asset Tooling's own GEOS enclosure check (scripts/verify-outpost-house-enclosures.py), run with uv on one plan file. Missing uv, Python or Shapely fails here. */
function runOracle(plan?: string) {
  const script = join(resolve(assets!), 'scripts/verify-outpost-house-enclosures.py');
  const uv = process.env.OUTPOST_UV ?? 'uv';
  let result;
  try {
    result = Bun.spawnSync([uv, 'run', '--script', script, ...(plan ? ['--plan', plan, ...oracleCase] : ['--help'])], { stdout: 'pipe', stderr: 'pipe' });
  } catch (error) {
    throw new Error(`The enclosure oracle needs uv (OUTPOST_UV, default "uv") to run ${script} with its Shapely dependency: ${(error as Error).message}`);
  }
  const [stdout, stderr] = [result.stdout.toString(), result.stderr.toString()];
  if (!plan) {
    if (result.exitCode !== 0) throw new Error(`The enclosure oracle could not start (uv, Python or Shapely missing?), exit ${result.exitCode}:\n${stderr}`);
    if (!stdout.includes('--plan')) throw new Error(`${script} has no --plan interface; it needs moritzbrantner/asset-tooling#1107`);
    return stdout;
  }
  let verdict;
  try { verdict = JSON.parse(stdout); } catch { throw new Error(`The enclosure oracle gave no verdict for ${plan} (exit ${result.exitCode}):\n${stderr}`); }
  return { exitCode: result.exitCode, ...verdict };
}

test.skipIf(!assets)('the producer\'s GEOS enclosure oracle accepts a Studio-baked recessed long house and rejects broken copies of it', async () => {
  runOracle();
  const out = await mkdtemp(join(tmpdir(), 'procgen-outpost-oracle-'));
  try {
    const project = await openProject({ out, 'workflow-editor': editor, 'workflow-runner': runner, 'asset-tooling': resolve(assets!) }, resolve(import.meta.dir, '../..'));
    const shipped = JSON.parse(await readFile(project.workflow, 'utf8'));
    const run = await readRun(await project.bake(project.compile(JSON.stringify(planOnly(shipped, 7,
      { house: { family: 'long-house', entry: 'recessed', flooring: 'planks' }, attachment: 'none' }))), crypto.randomUUID()));
    expect(run.recipe).toEqual({ variant: 'long-house',
      set: { entryProfile: 'recessed', flooring: 'planks', partition: null, roof: 'slate', attachment: 'none' }, seeds: { layout: 7 } });

    // The exact plan.json of the run. The oracle polygonizes the placed wall bays and requires one closed room of 10 × 6 − 2 × 1 = 58 m², the door
    // bay recessed at x = −5 + 5 + 1 = 1, the declared enclosure equal to that room, and a floor outline and tile union exactly covering the room
    // inside the plinths with no tile counted twice.
    const actual = runOracle(join(run.dir, 'plan.json'));
    console.log('Outpost enclosure oracle on the Studio-baked plan:', JSON.stringify(actual));
    expect(actual).toMatchObject({ exitCode: 0, verdict: 'pass', enclosedArea: 58,
      case: { length: 10, span: 6, gable_front: false, slot: 5, entry: 'recessed', porch: false } });

    // Negative controls: scratch copies of the same plan, each broken one way, must fail the matching geometry invariant.
    const recess = run.plan.plan.entry;
    const floorTiles = /^Floor panel union or multiplicity differs from the enclosed room$/;
    const broken: Record<string, [reason: RegExp, corrupt: (copy: WrappedPlan) => void]> = {
      'one wall module removed': [/^0 closed rooms, expected one$/,
        (copy, items = copy.plan.items) => items.splice(items.findIndex(item => item.key === 'outpost.kit.wall'), 1)],
      'one floor tile omitted': [floorTiles, copy => copy.plan.floor.tiles.splice(0, 1)],
      'one floor tile duplicated': [floorTiles, copy => copy.plan.floor.tiles.push(structuredClone(copy.plan.floor.tiles[0]!))],
      // The door frame back on the facade leaves the full 60 m² rectangle closed.
      'recessed doorway moved back out to the facade': [/^Incorrect enclosed area 60(\.0)?$/, copy => {
        copy.plan.items.find(item => item.key === 'outpost.kit.wall-door' && item.entry === 'recess')!.translation[2] = recess.facadeZ;
      }],
      // Still a valid 58 m² outline, but its notch no longer matches the walls.
      'declared recess displaced 2 m along the front': [/^Declared indoor outline differs from the polygonized walls$/, copy => {
        for (const point of copy.plan.footprint.enclosedOutline!) {
          if (point[0] >= recess.left && point[0] <= recess.right && point[1] >= recess.facadeZ - recess.depth) point[0] += 2;
        }
      }],
    };
    for (const [name, [reason, corrupt]] of Object.entries(broken)) {
      const copy = structuredClone(run.plan);
      corrupt(copy);
      expect(differences(run.plan, copy).length).toBeGreaterThan(0);
      const scratch = join(out, `${name.replaceAll(' ', '-')}.plan.json`);
      await writeFile(scratch, JSON.stringify(copy));
      const rejected = runOracle(scratch);
      console.log(`Outpost enclosure oracle, ${name}:`, rejected.verdict, '-', rejected.reason);
      expect({ name, exitCode: rejected.exitCode, verdict: rejected.verdict }).toEqual({ name, exitCode: 1, verdict: 'rejected' });
      expect(rejected.reason).toMatch(reason);
    }
    // The run's own plan.json was never touched.
    expect(await readFile(join(run.dir, 'plan.json'), 'utf8')).toBe(run.planText);
  } finally { await rm(out, { recursive: true, force: true }); }
}, 120_000);

/** Every path under a Studio output directory (dot directories such as `.building-*` included) with its file's SHA-256, or null for a directory. */
async function snapshot(dir: string): Promise<Record<string, string | null>> {
  if (!existsSync(dir)) return {};
  const paths = (await readdir(dir, { recursive: true })).sort();
  return Object.fromEntries(await Promise.all(paths.map(async path => [path, (await stat(join(dir, path))).isDirectory()
    ? null : createHash('sha256').update(await readFile(join(dir, path))).digest('hex')])));
}

test.skipIf(!assets)('the headless bake rejects an out-of-range or fractional layout seed without publishing a run', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'procgen-outpost-bad-seed-'));
  const out = join(temp, 'studio');
  try {
    const shipped = JSON.parse(await readFile(join(import.meta.dir, 'workflow.json'), 'utf8'));
    /** `bun src/cli.ts bake` as a subprocess on the plan-only graph with only the upstream layout seed replaced. */
    const bake = async (seed: number) => {
      const workflow = join(temp, `seed-${seed}.workflow.json`);
      await writeFile(workflow, JSON.stringify(planOnly(shipped, seed), null, 2));
      const result = Bun.spawnSync(['bun', 'src/cli.ts', 'bake', '--project', 'projects/outpost/project.ts', '--workflow', workflow, '--out', out,
        '--asset-tooling', resolve(assets!), '--workflow-editor', editor, '--workflow-runner', runner],
      { cwd: resolve(import.meta.dir, '../..'), stdout: 'pipe', stderr: 'pipe' });
      return { seed, exitCode: result.exitCode, stdout: result.stdout.toString().trim(), stderr: result.stderr.toString().trim() };
    };
    const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
    const expectPublished = async (result: Awaited<ReturnType<typeof bake>>, layout: number) => {
      expect({ seed: result.seed, exitCode: result.exitCode, stderr: result.stderr })
        .toEqual({ seed: layout, exitCode: 0, stderr: 'Plan the house with Asset Tooling\nDraw the floor plan' });
      expect(result.stdout).toStartWith(join(out, 'runs') + '/');
      const run = await readRun(result.stdout);
      expect(run.recipe.seeds).toEqual({ layout });
      expect(run.plan.plan.items.length).toBeGreaterThan(0);
      expect([run.receipt.planSha256, run.receipt.recipeSha256]).toEqual([sha256(run.planText), sha256(run.recipeText)]);
      expect(run.receipt.evidence.runId).toBe(result.stdout.split('/').at(-1));
      return run;
    };

    // Positive control: seed 0 reaches the real planner and publishes plan, recipe and receipt, so missing prerequisites cannot pass as rejections.
    const valid = await expectPublished(await bake(0), 0);
    const before = await snapshot(out);
    expect(Object.keys(before).filter(path => path.endsWith('workflow.receipt.json'))).toEqual([relative(out, join(valid.dir, 'workflow.receipt.json'))]);

    // The producer's seed domain (Asset Tooling src/outpost-house-recipe.ts, SEED_MAX = 2 ** 31 - 1) is the integers 0..2147483647.
    for (const seed of [-1, 0.5, 2147483648]) {
      const rejected = await bake(seed);
      console.log(`Outpost bake with layout seed ${seed}:`, JSON.stringify({ exitCode: rejected.exitCode, stdout: rejected.stdout, stderr: rejected.stderr }));
      // Studio's graph check rejects it before the planner runs (no progress line), naming the setting and its allowed range.
      expect(rejected).toEqual({ seed, exitCode: 1, stdout: '', stderr: 'Layout seed must be an integer from 0 to 2147483647' });
      // Nothing published, staged or changed: the output tree, the valid run's files included byte for byte, is identical.
      expect(differences(before, await snapshot(out))).toEqual([]);
    }

    // The documented maximum is accepted. Its run is the only change, which also shows that the snapshot comparison sees a published run.
    const highest = await expectPublished(await bake(2147483647), 2147483647);
    const added = differences(before, await snapshot(out));
    expect(added).toContain(relative(out, join(highest.dir, 'workflow.receipt.json')));
    expect(added.every(path => path.startsWith(relative(out, highest.dir)))).toBe(true);
    expect(await readRun(valid.dir)).toEqual(valid);
  } finally { await rm(temp, { recursive: true, force: true }); }
}, 60_000);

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
    const project = await openProject({ out, 'workflow-editor': editor, 'workflow-runner': runner, 'asset-tooling': resolve(assets!) }, resolve(import.meta.dir, '../..'));
    const graph = project.compile(await readFile(project.workflow, 'utf8'));
    const first = await project.bake(graph, crypto.randomUUID());
    const zip = unzipSync(await readFile(join(first, 'house-project.zip')));
    const model = Buffer.from(zip['house.glb']!);
    const doc = JSON.parse(model.subarray(20, 20 + model.readUInt32LE(12)).toString());
    expect(doc.images.length).toBeGreaterThan(0);
    expect(doc.images.every((image: { bufferView?: number }) => image.bufferView !== undefined)).toBe(true);
    const plan = JSON.parse(Buffer.from(zip['plan.json']!).toString()).plan;
    expect(plan.porch.supports.length).toBe(2);
    expect(plan.floor.tiles.length).toBeGreaterThan(0);
    expect(Buffer.from(zip['explore.html']!).toString()).toContain(model.toString('base64'));
    const saved = project.compile(Buffer.from(zip['workflow.json']!).toString());
    const repeated = await project.bake(saved, crypto.randomUUID());
    const receipt = JSON.parse(await readFile(join(repeated, 'workflow.receipt.json'), 'utf8'));
    expect(receipt.model.sha256).toBe(createHash('sha256').update(model).digest('hex'));
    expect(await readFile(join(repeated, 'house.glb'))).toEqual(model);
    expect(receipt.model.executed).toEqual([]);
    expect(receipt.model.reused.length).toBeGreaterThan(0);
  } finally { await rm(out, { recursive: true, force: true }); }
}, 240_000);
