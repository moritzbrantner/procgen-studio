// The editor's live preview, in a browser against the real producer. Run explicitly with Bun, Chromium, the built
// Workflow Editor and Runner, Asset Tooling with its preview session (asset-tooling#1454) and the pinned Blender:
//
//   PLAYWRIGHT_MODULE=/abs/playwright/index.mjs GEOMETRY_ASSET_TOOLING=/abs/asset-tooling ASSET_TOOLING_BLENDER=/abs/blender \
//     [PREVIEW_SCREENSHOTS=/abs/dir] [GEOMETRY_PRODUCER_CACHE=/abs/dir] bun test/preview.browser.ts
//
// Closed, the pane computes nothing. Open, it shows the selected node; a committed value shows a new picture; a pinned
// node stays in view while an upstream node is edited; changing the last node of the starter chain runs one node and
// changing the first runs them all; the camera stays where it was put; a node that cannot be made says why and leaves
// the last picture. Then a Town House: its first preview says that its nodes are being built, and `Windows` and
// `Wide Windows` change the house. The seconds from each change to the picture are printed at the end.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openProject } from '../projects/geometry/project.ts';
import { serveStudio } from '../src/server.ts';
import { pinnedCheckout } from '../src/producers.ts';
import type { Locator, Page } from 'playwright-core';

const { chromium }: typeof import('playwright-core') = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const studio = resolve(import.meta.dir, '..');
const assets = resolve(process.env.GEOMETRY_ASSET_TOOLING ?? pinnedCheckout('asset-tooling'));
const shots = process.env.PREVIEW_SCREENSHOTS;
const out = await mkdtemp(join(tmpdir(), 'preview-browser-'));
const project = await openProject({ out, 'asset-tooling': assets,
  ...(process.env.GEOMETRY_PRODUCER_CACHE ? { 'producer-cache': process.env.GEOMETRY_PRODUCER_CACHE } : {}),
  ...(process.env.WORKFLOW_EDITOR_TEST_DIR ? { 'workflow-editor': process.env.WORKFLOW_EDITOR_TEST_DIR } : {}),
  ...(process.env.WORKFLOW_RUNNER_TEST_DIR ? { 'workflow-runner': process.env.WORKFLOW_RUNNER_TEST_DIR } : {}) }, studio);
assert.equal(typeof project.preview, 'function', 'this Asset Tooling checkout has no preview session');
const initial = await project.compile(await readFile(project.workflow, 'utf8'));
const server = serveStudio(project, initial.file, 0);
if (shots) await mkdir(shots, { recursive: true });
const shoot = (page: Page, name: string) => shots && page.screenshot({ path: join(shots, name) });
const url = (path: string) => new URL(path, server.url).href;
const timings: { change: string; seconds: number; ran: number; reused: number }[] = [];

/** A graph of one Town House, from the catalog's own template. */
function houseWorkflow() {
  const template = project.catalog.templates.find(item => item.label === 'Town House');
  assert.ok(template, 'the library has a Town House');
  const { kind, label, data, inputs, outputs } = template;
  return { format: '@moritzbrantner/workflow-editor/document', version: 1, exportedAt: '2026-12-25T00:00:00.000Z', documentId: 'preview-house',
    documentName: 'A town house', document: { nodes: [{ id: 'house', kind, label, x: 60, y: 40, data, inputs, outputs }], edges: [] } };
}

let browser;
try {
  browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1720, height: 1000 } });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  let asked = 0;
  page.on('request', request => { if (new URL(request.url()).pathname === '/api/preview') asked += 1; });
  await page.goto(url('/studio'));
  const nodeById = (id: string) => page.locator(`[data-slot=workflow-builder-node][data-node-id="${id}"]`);
  const title = (node: Locator) => node.locator('[data-slot=workflow-node-select]');
  const pane = page.getByRole('complementary', { name: 'Preview', exact: true });
  const state = async () => ({
    shown: Number(await pane.getAttribute('data-preview-shown')), status: await pane.getAttribute('data-preview-status'),
    node: await pane.getAttribute('data-preview-node'), seconds: Number(await pane.getAttribute('data-preview-seconds')),
    ran: Number(await pane.getAttribute('data-preview-ran')), reused: Number(await pane.getAttribute('data-preview-reused')),
    camera: await pane.getAttribute('data-preview-camera'),
  });
  /** Waits for the pane's next picture and records how long it took from the change. */
  async function nextPicture(label: string, before: number, timeout = 30_000) {
    await page.waitForFunction(count => {
      const element = document.querySelector('.r077-preview');
      return element?.getAttribute('data-preview-status') === 'shown' && Number(element.getAttribute('data-preview-shown')) > count;
    }, before, { timeout });
    const now = await state();
    timings.push({ change: label, seconds: now.seconds, ran: now.ran, reused: now.reused });
    return now;
  }
  const commit = async (field: Locator, value: string | number) => { await field.fill(String(value)); await field.press('Enter'); };
  const picture = () => pane.locator('iframe').screenshot();

  // Closed, the pane is not there and nothing is computed, whatever is selected or edited.
  await nodeById('blocks').waitFor();
  assert.equal(await pane.count(), 0);
  await title(nodeById('blocks')).click();
  const turns = nodeById('spiral').getByRole('spinbutton', { name: 'Spiral · Turns' });
  const originalTurns = await turns.inputValue();
  await commit(turns, Number(originalTurns) + 1);
  await commit(turns, originalTurns);
  await page.waitForTimeout(500);
  assert.equal(asked, 0, 'a closed pane asks for nothing');
  assert.deepEqual(await readdir(out).then(names => names.filter(name => name === 'previews')), []);

  // Open, it shows the selected node: the last of the starter chain, with every group before it.
  await page.getByRole('button', { name: 'Split', exact: true }).click();
  let now = await nextPicture('open the pane on Instance on Points (first request, starter family)', 0, 120_000);
  assert.equal(now.node, 'blocks');
  assert.deepEqual([now.ran, now.reused], [5, 0], 'the node and the four groups it depends on');
  assert.match(await pane.getByRole('heading').innerText(), /Preview: Instance on Points/);
  assert.match(await pane.getByRole('list', { name: 'Output' }).innerText(), /Instances: \d+ instances/);
  assert.match(await pane.getByRole('status').innerText(), /Ran .*Instance on Points.*Picture .* after the change\. A preview, not a run/s);
  await shoot(page, 'chain-instance-on-points.png');
  await page.getByRole('img', { name: 'Preview Instance on Points', exact:true }).waitFor();
  await page.getByRole('button', { name:'Preview', exact:true }).click();
  assert.ok(await page.getByRole('complementary', {name:'Preview parameters'}).isVisible());
  assert.equal(await page.locator('[data-slot=workflow-builder-surface]').isVisible(), false);
  await shoot(page, 'preview-mode.png');
  await page.getByRole('button', {name:'Split', exact:true}).click();
  assert.equal(asked,1,'changing view keeps the same render');
  const firstPicture = await picture();

  // The camera is the person's: orbit it, and a later update leaves it there.
  const frame = await pane.locator('iframe').boundingBox();
  await page.mouse.move(frame!.x + frame!.width / 2, frame!.y + frame!.height / 2);
  await page.mouse.down();
  await page.mouse.move(frame!.x + frame!.width / 2 + 140, frame!.y + frame!.height / 2 - 40, { steps: 6 });
  await page.mouse.up();

  // Pin it, select the first node and change it there: the pinned node's picture follows, and every group runs again.
  await pane.getByRole('button', { name: 'Pin' }).click();
  await title(nodeById('spiral')).click();
  await page.waitForTimeout(400);
  assert.equal((await state()).shown, 1, 'selecting another node leaves a pinned preview alone');
  await commit(turns, Number(originalTurns) + 2);
  now = await nextPicture('change the first node (Spiral Turns), pinned on the last', 1);
  assert.equal(now.node, 'blocks');
  assert.deepEqual([now.ran, now.reused], [5, 0], 'a change to the first node runs all five groups');
  const orbited = now.camera;
  assert.notEqual(Buffer.compare(await picture(), firstPicture), 0, 'the picture changed');
  await shoot(page, 'chain-first-node-changed.png');

  // Change the last node: one group runs, the four before it are reused.
  await title(nodeById('blocks')).click();
  const scale = nodeById('blocks').getByRole('spinbutton').first();
  await commit(scale, Number(await scale.inputValue()) + 0.5);
  now = await nextPicture('change the last node (Instance on Points)', 2);
  assert.deepEqual([now.ran, now.reused], [1, 4], 'a change to the last node runs that node alone');
  assert.equal(now.camera, orbited, 'the camera stayed where it was put');
  await shoot(page, 'chain-last-node-changed.png');

  // Without a pin the pane follows the selection; a node in the middle is already made.
  await pane.getByRole('button', { name: 'Unpin' }).click();
  await title(nodeById('tube')).click();
  now = await nextPicture('select Curve to Mesh (already made)', 3);
  assert.equal(now.node, 'tube');
  assert.deepEqual([now.ran, now.reused], [0, 2]);
  assert.match(await pane.getByRole('list', { name: 'Output' }).innerText(), /Mesh: mesh: \d+ vertices, \d+ triangles/);

  // A node that cannot be made says why, and the last picture stays.
  const lastGood = await picture();
  await page.getByLabel('Search node palette').fill('Set Material');
  await page.getByRole('button', { name: 'Add Set Material', exact: true }).click();
  const added = page.locator('[data-slot=workflow-builder-node]').last();
  await title(added).click();
  const alert = pane.getByRole('alert');
  await alert.waitFor({ timeout: 30_000 });
  assert.match(await alert.innerText(), /material 'Material' is not bound.*The picture shows the last geometry that worked, Curve to Mesh/s);
  assert.equal(Buffer.compare(await picture(), lastGood), 0, 'the last good picture is still drawn');
  await shoot(page, 'chain-error-keeps-last-picture.png');

  // Closed again, an edit asks for nothing.
  await pane.getByRole('button', { name: 'Close' }).click();
  assert.equal(await pane.count(), 0);
  const askedBefore = asked;
  await commit(turns, originalTurns);
  await page.waitForTimeout(500);
  assert.equal(asked, askedBefore);

  // A Town House. Its family's nodes are built by the first preview, and the pane says so while it waits.
  const house = join(out, 'house.workflow.json');
  await writeFile(house, JSON.stringify(houseWorkflow()));
  await page.locator('input[aria-label="Workflow file"]').setInputFiles(house);
  await nodeById('house').waitFor();
  await title(nodeById('house')).click();
  await page.getByRole('button', { name: 'Split', exact: true }).click();
  await pane.getByRole('status').filter({ hasText: /Building Town House's nodes/ }).waitFor({ timeout: 60_000 });
  await shoot(page, 'town-house-building.png');
  now = await nextPicture('Town House, first request (builds its nodes)', 0, 600_000);
  assert.deepEqual([now.node, now.ran], ['house', 1]);
  assert.match(await pane.getByRole('status').innerText(), /of it building its nodes/);
  const windows = nodeById('house').getByRole('spinbutton', { name: 'Town House · Windows' });
  const wide = nodeById('house').getByRole('spinbutton', { name: 'Town House · Wide Windows' });
  const triangles = async () => Number(/(\d+) triangles/.exec(await pane.getByRole('list', { name: 'Output' }).innerText())![1]);
  const counts: Record<string, number> = {};
  let count = 1;
  for (const [field, name, value] of [[windows, 'Windows', 0.2], [windows, 'Windows', 1], [wide, 'Wide Windows', 0], [wide, 'Wide Windows', 1]] as const) {
    if (Number(await field.inputValue()) !== value) {
      await commit(field, value);
      now = await nextPicture(`Town House, ${name} ${value}`, count);
      count = now.shown;
      assert.deepEqual([now.ran, now.reused], [1, 0]);
    }
    counts[`${name} ${value}`] = await triangles();
    const shown = counts[`${name} ${value}`]!.toLocaleString('en-US') + ' tris';
    assert.ok((await page.locator('.r077-picture').innerText()).includes(shown), shown);
    await shoot(page, `town-house-${name.toLowerCase().replace(' ', '-')}-${value}.png`);
  }
  assert.ok(counts['Windows 1']! > counts['Windows 0.2']!, 'more windows, more triangles');
  assert.notEqual(counts['Wide Windows 1'], counts['Wide Windows 0'], 'wide windows change the house');

  // Editing the inspector in the large view follows exactly the same preview path.
  await page.locator('.r077-picture').click();
  const inspector = page.getByRole('complementary', { name: 'Preview parameters' });
  await inspector.getByRole('spinbutton', { name: /^Wide Windows/i }).fill('0');
  await inspector.getByRole('button', { name: 'Apply', exact: true }).click();
  await nextPicture('change Wide Windows in the large preview', count);
  assert.equal(await triangles(), counts['Wide Windows 0']);
  await shoot(page, 'town-house-preview.png');

  // A preview is not a run: nothing under runs/, and the run controls show no output.
  assert.deepEqual((await readdir(out)).filter(name => name === 'runs'), []);
  assert.equal(await page.getByRole('link', { name: 'Open run receipt' }).count(), 0);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ timings, triangles: counts }, null, 2));
} finally {
  await browser?.close();
  server.stop(true);
  await project.closePreview?.();
  await rm(out, { recursive: true, force: true });
}
