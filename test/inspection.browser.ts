import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const { chromium }: typeof import('playwright-core') = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const root = resolve(process.argv[2] ?? 'artifacts/inspection/forest');
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL!, args: ['--disable-gpu'] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 920 } });
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(pathToFileURL(resolve(root, 'index.html')).href + '#view');
  await page.locator('#candidate').evaluate((img: HTMLImageElement) => img.decode());
  assert.equal(await page.locator('h2').textContent(), 'Custom camera');
  await page.locator('#list button').filter({ hasText: 'House' }).click();
  await page.locator('#candidate').evaluate((img: HTMLImageElement) => img.decode());
  await page.screenshot({ path: resolve(root, 'inspection.png') });
  await page.locator('#list button').filter({ hasText: 'Custom camera' }).click();
  await page.keyboard.press('4');
  assert(await page.locator('#mask').isVisible());
  await page.getByText('Inspect peak', { exact: true }).click();
  assert.match(
    await page.locator('#candidate').evaluate((img: HTMLImageElement) => getComputedStyle(img).transform),
    /^matrix\(4,/
  );
  await page.getByText('Fit', { exact: true }).click();
  await page.getByText('Split', { exact: true }).click();
  const box = await page.locator('#stage').boundingBox();
  await page.mouse.move(box!.x + box!.width * 0.5, box!.y + 100);
  await page.mouse.down();
  await page.mouse.move(box!.x + box!.width * 0.7, box!.y + 100);
  await page.mouse.up();
  assert.equal(await page.locator('#slider').inputValue(), '70');
  await page.locator('#status').selectOption('issue');
  await page.locator('#note').fill('Missing forest');
  await page.reload();
  assert.equal(await page.locator('#note').inputValue(), 'Missing forest');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export notes' }).click();
  const notes = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  assert.deepEqual(notes.notes.view, { status: 'issue', note: 'Missing forest' });
  await page.locator('#filter').selectOption('issue');
  assert.equal(await page.locator('#list button').count(), 1);
  await page.locator('#filter').selectOption('flight');
  assert.equal(await page.locator('#list button').count(), 60);
  await page.locator('#next').click();
  assert.match(page.url(), /#flight-30$/);
  await page.locator('#movies + details summary').click();
  await page.locator('#forwardFrame').click();
  assert.equal(await page.locator('#seek').inputValue(), '16');
  await page.waitForFunction(() =>
    [...document.querySelectorAll('video')].every(
      (v) => v.readyState >= 2 && !v.seeking && Math.abs(v.currentTime - 0.55) < 0.01
    )
  );
  await page.locator('#movies + details summary').click();
  await page.setViewportSize({ width: 375, height: 812 });
  await page.locator('#filter').selectOption('all');
  await page.locator('#candidate').evaluate((img: HTMLImageElement) => img.decode());
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: resolve(root, 'mobile.png'), fullPage: true });
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
