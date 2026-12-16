import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const output = resolve('artifacts/guide');
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ args: ['--disable-gpu'] });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(pathToFileURL(resolve('dist/pages/guide/index.html')).href);
  const search = page.getByRole('searchbox');
  const results = page.locator('details:visible');
  const count = await results.count();
  assert(count > 1);
  await search.fill('inverted BARK');
  assert.equal(await results.count(), 1);
  await page.getByText('Grow trees', { exact: false }).first().click();
  await page.getByRole('link', { name: 'winding verifier' }).waitFor();
  await page.screenshot({ path: resolve(output, 'search.png') });
  await page.getByRole('link', { name: 'Link to this topic' }).click();
  await page.reload();
  await page.getByRole('link', { name: 'winding verifier' }).waitFor();
  await search.fill('impossible query');
  assert.equal(await results.count(), 0);
  assert.match(await page.locator('output').innerText(), /No matches/);
  await search.fill('');
  assert.equal(await results.count(), count);
  await page.setViewportSize({ width: 375, height: 812 });
  await search.fill('worldgen lake');
  await page.getByText('Trace uphill water', { exact: false }).first().click();
  await page.getByRole('link', { name: 'the east bank' }).waitFor();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: resolve(output, 'mobile.png'), fullPage: true });
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
