// Run after assembling the verified Pages archive. Exercise the project subpath without a server.
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const root = resolve(import.meta.dir, '../dist/pages');
const base = 'https://example.test/procgen-studio/';
const browser = await chromium.launch({ args: ['--disable-gpu'] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(10000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname.slice('/procgen-studio/'.length);
    const file = join(root, path || '.', url.pathname.endsWith('/') ? 'index.html' : '');
    if (!url.href.startsWith(base) || !await Bun.file(file).exists()) {
      errors.push(url.href);
      await route.abort();
      return;
    }
    await route.fulfill({ path: file });
  });
  const link = (name: string) => page.getByRole('link', { name, exact: true });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const fits = async () => assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), page.url());
  const shot = async (name: string) => {
    await page.screenshot({ path: resolve(root, '../../artifacts/screenshots', name + '.png'), fullPage: true });
  };
  await page.goto(base);
  await fits();
  await link('Explore maps').click();
  assert.equal(await page.locator('polyline.way').count(), 36);
  await page.locator('#minimap .map').hover();
  assert.equal(await page.locator('.map i:visible').count(), 2);
  await link('Switch to seed blue lake').click();
  assert.equal(await page.locator('polyline.way').count(), 6);
  await shot('world-plan');
  await link('Edit graph').click();
  await button('Seed').click();
  const seed = page.getByRole('textbox', { name: /world seed/i }).last();
  assert.equal(await seed.inputValue(), 'blue lake');
  await seed.fill('river bend');
  await button('Apply').click();
  const download = page.waitForEvent('download');
  await button('Save workflow').click();
  const saved = await Bun.file(await (await download).path()).json();
  assert.equal(saved.document.nodes.find((node: { id: string }) => node.id === 'seed').data.seed, 'river bend');
  // The page runs the changed graph itself, and cancels a run that is under way.
  await button('Run workflow').click();
  await button('Cancel run').click();
  await page.getByText('Workflow cancelled.').first().waitFor();
  await button('Run workflow').click();
  await shot('world-running');
  const inspect = link('Inspect world');
  await inspect.waitFor({ timeout: 180_000 });
  await shot('world-run');
  const opened = page.waitForEvent('popup');
  await inspect.click();
  const viewer = await opened;
  await viewer.getByRole('heading', { name: 'river bend' }).waitFor();
  assert(await viewer.evaluate(async () => Promise.all(Array.from(document.images, async image => { await image.decode(); return image.naturalWidth; }))
    .then(widths => widths.every(width => width === 832))));
  assert(await viewer.locator('polyline.way').count() > 0);
  await viewer.screenshot({ path: resolve(root, '../../artifacts/screenshots/world-run-viewer.png'), fullPage: true });
  const map = viewer.waitForEvent('download');
  await viewer.getByRole('link', { name: 'Minimap' }).click();
  assert.equal((await map).suggestedFilename(), 'minimap.png');
  await viewer.close();
  await link('Explore maps').click();
  await link('← Procgen Studio').click();
  await link('Inspect tiles').click();
  await button('Show tile codes').click();
  assert.equal(await page.locator('.cell:visible').count(), 30);
  assert.equal(await page.locator('.cell.pin').textContent(), '1111');
  const grid = await page.locator('.cell').allTextContents();
  await link('Switch to seed 8').click();
  assert.notDeepEqual(await page.locator('.cell').allTextContents(), grid);
  await link('← Procgen Studio').click();
  await link('Compare renders').click();
  await button('Differences').click();
  await page.getByAltText('Changed pixels').waitFor();
  await page.locator('#note').fill('Check the trees beside the lake');
  const review = page.waitForEvent('download');
  await button('Export notes').click();
  const report = await Bun.file(await (await review).path()).json();
  assert.equal(report.notes.overview.note, 'Check the trees beside the lake');
  await link('← Procgen Studio').click();
  await link('See the district').click();
  assert.equal(await page.locator('figure').count(), 3);
  await link('Edit linked assemblies').click();
  const assemblies = page.getByLabel('Linked assembly');
  await assemblies.selectOption('clocktower');
  await shot('assemblies');
  await assemblies.selectOption('shade-clock');
  assert.equal(await assemblies.inputValue(), 'shade-clock');
  const libraryDownload = page.waitForEvent('download');
  await button('Save library').click();
  const library = await Bun.file(await (await libraryDownload).path()).json();
  assert.equal(library.assemblies.length, await assemblies.locator('option').count());
  assert(library.assemblies.some((part: { id: string }) => part.id === 'clocktower'));
  for (const id of ['field-path', 'woodland', 'badlands', 'garden', 'baked-cliffs', 'house']) {
    await page.goto(base + id + '/workflow.html');
    await button('Save workflow').waitFor();
    await page.locator('[data-slot=workflow-builder-node]').first().waitFor();
    const alerts = await page.getByRole('alert').allTextContents();
    if (id === 'woodland') {
      assert.equal(alerts.length, 1);
      assert.match(alerts[0]!, /MTree .*interface is unchanged, but its geometry may differ/);
    } else assert.deepEqual(alerts, [], id);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await button('Show the editor anyway').waitFor();
  await fits();
  await link('Compare views').click();
  await fits();
  await link('← Procgen Studio').click();
  await fits();
  await page.goto(base);
  await page.evaluate(async () => Promise.all(Array.from(document.images, image => {
    image.loading = 'eager';
    return image.decode();
  })));
  await shot('gallery-mobile');
  for (const id of ['field-path', 'worldgen', 'forest', 'assemblies']) {
    await page.goto(base + id + '/');
    await fits();
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
