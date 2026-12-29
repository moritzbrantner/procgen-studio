// Run explicitly with Bun, Chromium, the built Workflow Editor and Runner, Asset Tooling and the WFC kernel:
//
//   PLAYWRIGHT_MODULE=/abs/playwright FIELD_PATH_ASSET_TOOLING=/abs/asset-tooling \
//     FIELD_PATH_WFC_KERNEL=/abs/wfc-simple-tiled [FIELD_PATH_SCREENSHOTS=/abs/dir] bun test/field-path.browser.ts
//
// Edits the seed and a pin in the Studio inspector, saves and runs the graph, inspects the composed layout, replays the
// saved file headlessly and bakes seed variations from the Variations panel.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { openProject } from '../projects/field-path/project.ts';
import { serveStudio } from '../src/server.ts';
import type { BatchEntry } from '../src/batches.ts';
import { pinnedCheckout } from '../src/producers.ts';
import type { Page } from 'playwright-core';
import type { SavedFile } from './graph.ts';

const { chromium }: typeof import('playwright-core') = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const studio = resolve(import.meta.dir, '..');
const assets = resolve(process.env.FIELD_PATH_ASSET_TOOLING ?? pinnedCheckout('asset-tooling'));
const kernel = resolve(process.env.FIELD_PATH_WFC_KERNEL ?? '../rust-kernels/target/release/wfc-simple-tiled');
const shots = process.env.FIELD_PATH_SCREENSHOTS;
const out = await mkdtemp(join(tmpdir(), 'field-path-browser-'));
const project = await openProject({ out, 'asset-tooling': assets, 'wfc-kernel': kernel }, studio);
const initial = await project.compile(await readFile(project.workflow, 'utf8'));
const server = serveStudio(project, initial.file, 0);
if (shots) await mkdir(shots, { recursive: true });
const shoot = (page: Page, name: string) => shots && page.screenshot({ path: join(shots, name) });
let browser;
try {
  browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(new URL('/studio', server.url).href);
  await page.getByRole('button', { name: 'Collapse a tile layout (WFC)', exact: true }).click();
  const seed = page.getByRole('spinbutton', { name: /layout seed/i });
  assert.equal(await seed.inputValue(), '7');
  await seed.fill('11');
  const pins = page.getByRole('textbox', { name: /pinned cells/i });
  await pins.fill('[{"x": 3, "y": 2, "tile": "path.1110"}]');
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save workflow' }).click();
  const saved = join(out, 'authored.workflow.json');
  await (await download).saveAs(saved);
  const savedLayout = (JSON.parse(await readFile(saved, 'utf8')) as SavedFile).document.nodes.find(node => node.kind === 'field-path.wfc')!.data;
  assert.equal(savedLayout.seed, 11);
  assert.deepEqual(savedLayout.pins, [{ x: 3, y: 2, tile: 'path.1110' }]);

  const started = page.waitForResponse(r => r.url().endsWith('/api/runs') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Run workflow' }).click();
  const { id } = await (await started).json();
  await page.getByRole('link', { name: 'Inspect layout' }).waitFor({ timeout: 120_000 });
  const layout = await Bun.file(join(out, 'runs', id, 'layout.json')).json();
  const request = await Bun.file(join(out, 'runs', id, 'kernel-request.json')).json();
  assert.equal(layout.seed, '11');
  assert.equal(request.seed, '11');
  assert.deepEqual(request.fixed.find((cell: { x: number; y: number }) => cell.x === 3 && cell.y === 2), { x: 3, y: 2, tiles: [0b1110] });
  assert.equal(layout.grid[2][3], 'path.1110');
  assert.equal(layout.evaluation.mismatches.length + layout.evaluation.openEdges.length, 0);
  await page.getByText('Run events', { exact: false }).click();
  await shoot(page, 'field-path-studio.png');
  await page.getByRole('spinbutton', { name: /layout seed/i }).scrollIntoViewIfNeeded();
  await shoot(page, 'field-path-inspector.png');
  await page.evaluate(() => window.scrollTo(0, 0));

  const viewer = await browser.newPage({ viewport: { width: 1280, height: 760 } });
  viewer.on('pageerror', error => errors.push(error.message));
  await viewer.goto(new URL(`/runs/${id}/explore.html`, server.url).href);
  const image = viewer.getByRole('img', { name: /composed 6 by 5 field-path layout/i });
  assert.deepEqual(await image.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]), [384, 320]);
  await viewer.getByRole('button', { name: 'Show tile codes' }).click();
  assert.equal(await viewer.locator('.cell.pin').count(), 1);
  assert.equal(await viewer.locator('.cell.pin').textContent(), '1110');
  await shoot(viewer, 'field-path-viewer.png');

  // The saved file replays headlessly to the same grid.
  const replay = Bun.spawn([process.execPath, 'src/cli.ts', 'bake', '--project', 'projects/field-path/project.ts', '--asset-tooling', assets,
    '--wfc-kernel', kernel, '--out', out, '--workflow', saved], { cwd: studio, stderr: 'inherit', stdout: 'pipe' });
  assert.equal(await replay.exited, 0);
  const replayId = basename((await new Response(replay.stdout).text()).trim());
  assert.deepEqual((await Bun.file(join(out, 'runs', replayId, 'layout.json')).json()).grid, layout.grid);

  // Variations over the seed from the panel, compared side by side.
  await page.getByText('Variations', { exact: true }).click();
  await page.getByRole('button', { name: 'Add setting' }).click();
  await page.getByRole('combobox', { name: 'Node' }).selectOption('Collapse a tile layout (WFC)');
  await page.getByRole('combobox', { name: 'Setting' }).selectOption({ label: 'Layout seed' });
  await page.getByRole('textbox', { name: 'Values' }).fill('1, 2, 3, 4');
  await page.getByRole('button', { name: 'Bake 4 variations' }).click();
  await page.getByText('4 of 4 baked').waitFor({ timeout: 240_000 });
  const href = await page.getByRole('link', { name: 'Compare variations' }).getAttribute('href');
  const batch = await Bun.file(join(out, 'batches', new URL(href!, server.url).searchParams.get('batch') + '.json')).json();
  const grids = await Promise.all(batch.variations.map(async (entry: BatchEntry) => {
    assert.equal(entry.status, 'succeeded');
    const run = await Bun.file(join(out, 'runs', entry.runId!, 'layout.json')).json();
    assert.equal(run.seed, String(entry.values['layout.seed']));
    assert.equal(run.grid[2][3], 'path.1110');
    return JSON.stringify(run.grid);
  }));
  assert.ok(new Set(grids).size >= 2, 'seed variations gave one layout');
  const compare = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  compare.on('pageerror', error => errors.push(error.message));
  await compare.goto(new URL(href!, server.url).href);
  await compare.locator('iframe').nth(3).waitFor();
  for (const frame of compare.frames().slice(1)) await frame.waitForLoadState('load');
  await compare.waitForTimeout(500);
  await shoot(compare, 'field-path-compare.png');
  assert.deepEqual(errors, []);
  console.log(`Verified the inspector seed and pin edit, run ${id}, its headless replay and ${new Set(grids).size} distinct layouts over 4 seeds.`);
} finally {
  await browser?.close();
  server.stop(true);
  await rm(out, { recursive: true, force: true });
}
