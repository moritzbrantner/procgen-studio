// Screenshot and exercise a completed local review. Build it first with the Studio CLI.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const [run, output] = process.argv.slice(2);
if (!run || !output) throw new Error('Expected review run and screenshot directory');
const root = resolve(run);
const { products } = await Bun.file(join(root, 'workflow.receipt.json')).json();
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1480, height: 940 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const open = file => page.goto(pathToFileURL(join(root, file)).href);
  const shot = name => page.screenshot({ path: join(output, name + '.png') });
  await open('workflow.html');
  await page.locator('[data-slot=workflow-builder-node]').first().waitFor();
  await shot('workflow');
  await open('explore.html');
  for (const [i, product] of products.entries()) {
    await page.locator('nav button').nth(i).click();
    await page.waitForFunction(id => document.body.dataset.ready === id, product.id);
    await page.locator('#model').click();
    await page.evaluate(() => Promise.all(Array.from(document.images, image => image.decode())));
    const levels = page.locator('#levels button');
    assert.equal(await levels.count(), product.levels.length);
    const name = product.key.replace(/[^a-z0-9.-]/gi, '_');
    if (product.generator) assert.ok((await page.locator('#key').innerText()).includes(product.generator));
    await shot(name);
    const previews = new Set();
    for (const [index, level] of product.levels.entries()) {
      const button = levels.nth(index);
      assert.ok((await button.innerText()).includes(level.triangles.toLocaleString('en-US') + ' triangles'));
      await button.click();
      assert.equal(await button.getAttribute('aria-pressed'), 'true');
      if (product.generator && index) await shot(name + '-' + level.variant);
      previews.add(await button.locator('img').getAttribute('src'));
    }
    assert.ok(previews.size > 1, 'Expected visibly different levels for ' + name);
    await levels.first().click();
    await page.locator('#wire').click();
    await shot(name + '-wire');
    await page.locator('#collisionMode').click();
    if (product.collisionTriangles) {
      if (product.convex) assert.match(await page.locator('#collision').innerText(), /Convex hull/);
      assert.ok((await page.locator('#collision').innerText()).includes(product.collisionTriangles + ' triangles'));
      assert.match(await page.locator('#size').innerText(), /^Collider /);
    } else {
      assert.match(await page.locator('#status').innerText(), product.collisionTriangles === 0 ? /Walk-through/ : /No collision declaration/);
    }
    await shot(name + '-collision');
    console.log(product.key, product.levels.map(l => l.triangles).join(' → '));
  }
  await page.setViewportSize({ width: 390, height: 840 });
  await page.locator('#model').click();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
