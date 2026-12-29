// Run explicitly with Chromium after `bun run producers`:
//
//   PLAYWRIGHT_MODULE=/abs/playwright/index.mjs heavy --gpu bun test/worldgen.browser.ts
//
// Edits the seed, a biome and the density in the Studio, runs the graph and inspects its three outputs. Screenshots go to
// artifacts/screenshots/.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openProject } from '../projects/worldgen/project.ts';
import { serveStudio } from '../src/server.ts';

const { chromium }: typeof import('playwright-core') = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const studio = resolve(import.meta.dir, '..');
const shots = join(studio, 'artifacts/screenshots');
await mkdir(shots, { recursive: true });
const out = await mkdtemp(join(tmpdir(), 'worldgen-browser-'));
const project = await openProject({ out }, studio);
const server = serveStudio(project, project.compile(await readFile(project.workflow, 'utf8')).file, 0);
let browser;
try {
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const run = async () => {
    const started = page.waitForResponse(response => response.url().endsWith('/api/runs') && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Run workflow' }).click();
    const { id } = await (await started).json();
    await page.waitForFunction(id => document.querySelector(`a[href*="${id}/explore.html"]`), id, { timeout: 120_000 });
    return id;
  };
  await page.goto(new URL('/studio', server.url).href);
  const saved = await run();
  await page.screenshot({ path: join(shots, 'worldgen-studio.png') });

  const viewer = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  viewer.on('pageerror', error => errors.push(error.message));
  await viewer.goto(new URL(`/runs/${saved}/explore.html`, server.url).href);
  const sizes = await viewer.locator('img').evaluateAll((images: HTMLImageElement[]) => images.map(image => [image.naturalWidth, image.naturalHeight]));
  assert.deepEqual(sizes, [[832, 832], [832, 832], [832, 832]]);
  const { ways } = await Bun.file(join(out, 'runs', saved, 'routes.json')).json();
  assert.equal(await viewer.locator('polyline.way').count(), ways.length);
  // The centre of a map is the centre of its bounds, and the other two maps mark it.
  await viewer.locator('#minimap .map').hover();
  assert.equal(await viewer.locator('#position').textContent(), 'x 32 m, z 32 m');
  assert.equal(await viewer.locator('.map i:visible').count(), 2);
  await viewer.mouse.move(0, 0);
  await viewer.screenshot({ path: join(shots, 'worldgen-outputs.png'), fullPage: true });

  await page.getByRole('button', { name: 'Seed', exact: true }).click();
  await page.getByRole('textbox', { name: /world seed/i }).fill('blue lake');
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await page.getByRole('button', { name: 'Biome', exact: true }).click();
  await page.getByRole('spinbutton', { name: /drylands: highest moisture/i }).fill('0');
  await page.screenshot({ path: join(shots, 'worldgen-biome.png') });
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await page.getByRole('button', { name: 'Settlement Rules', exact: true }).click();
  await page.getByRole('spinbutton', { name: /density/i }).last().fill('0');
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  const request = await Bun.file(join(out, 'runs', await run(), 'request.json')).json();
  assert.equal(request.seed, 'blue lake');
  assert.equal(request.biomes.drylands.maxMoisture, 0);
  assert.equal(request.settlements.density, 0);
  assert.deepEqual(errors, []);
  console.log(`Verified the saved graph's run ${saved}, its three outputs and an edited seed, biome and density. Screenshots: ${shots}`);
} finally {
  await browser?.close();
  server.stop(true);
  await rm(out, { recursive: true, force: true });
}
