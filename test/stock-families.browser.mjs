// Run with the same Playwright and producer setup as geometry.browser.mjs.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { techniqueExamples } from '../projects/geometry/steampunk/techniques.mjs';
import { openProject } from '../projects/geometry/project.mjs';
import { linkFamilies, expandFamilies } from '../projects/geometry/stock-families.mjs';
import { graphFromList } from '../projects/geometry/catalog.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const studio = resolve(import.meta.dir, '..');
const dir = await mkdtemp(join(tmpdir(), 'stock-browser-'));
const shots = process.env.FAMILY_SCREENSHOTS;
const project = await openProject({ out: dir, 'producer-cache': process.env.GAME_PARTS_CACHE }, studio);
const recipes = Bun.spawnSync(['python3', '-B', 'projects/geometry/steampunk/kit.py']);
const parts = JSON.parse(recipes.stdout.toString()).filter(item => ['sash', 'dark-sash', 'townhouse'].includes(item.id));
const linked = linkFamilies(parts);
const path = join(dir, 'families.json');
await Bun.write(path, JSON.stringify(linked));
const pageFile = join(dir, 'studio.html');
await Bun.write(pageFile, project.author(linked));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.setDefaultTimeout(5000);
try {
  await page.goto(pathToFileURL(pageFile).href);
  assert.equal(await page.getByLabel('Linked assembly').inputValue(), parts[0].id);
  await page.getByLabel('Workflow file').setInputFiles(path);
  const choose = page.getByLabel('Linked assembly');
  await choose.selectOption('sash');
  const click = name => page.getByRole('button', { name, exact: true }).first().click();
  await click('Sash window');
  await click('Focus Sash window');
  await click('Sill');
  await click('Focus Sill');
  const tile = page.getByRole('spinbutton', { name: 'Sill · Tile', exact: true });
  await tile.fill('1.5');
  await tile.press('Enter');
  if (shots) {
    await mkdir(shots, { recursive: true });
    await page.screenshot({path: join(shots, 'nested.png')});
  }
  await click('Apply shared edits');
  await choose.selectOption('dark-sash');
  assert.equal(await tile.inputValue(), '1.5');
  await tile.fill('2');
  await tile.press('Enter');
  const download = page.waitForEvent('download');
  await click('Save library');
  const saved = await Bun.file(await (await download).path()).json();
  const expanded = expandFamilies(saved);
  const values = Object.fromEntries(expanded.map(item => [item.id, item.nodes.find(n => n.label === 'Sill').settings.tile]));
  assert.deepEqual(values, {sash: 1.5, 'dark-sash': 2, townhouse: 1.5});
  for (const part of expanded) project.compile(JSON.stringify(graphFromList(part, project.catalog)));
  await Bun.write(path, JSON.stringify(linkFamilies(techniqueExamples())));
  await page.getByLabel('Workflow file').setInputFiles(path);
  await choose.selectOption('service-panel');
  await click('Warning Decal');
  await click('Focus Warning Decal');
  const strength = page.getByRole('spinbutton', { name: 'Warning Decal · Strength', exact: true });
  await strength.fill('0.76');
  await strength.press('Enter');
  if (shots) {
    await page.setViewportSize({width:1920,height:880});
    await click('Fit view');
    await page.screenshot({path: join(shots, 'panel.png')});
  }
  const edited = page.waitForEvent('download');
  await click('Save library');
  const panel = expandFamilies(await Bun.file(await (await edited).path()).json()).find(p => p.id === 'service-panel');
  assert.equal(panel.nodes.find(n => n.group === 'Warning Decal').settings.strength, .76);
  project.compile(JSON.stringify(graphFromList(panel, project.catalog)));
  assert.deepEqual(errors, []);
  console.log('Recompiled shared and local edits', values);
} catch (error) {
  console.error(errors, (await page.locator('body').innerText()).slice(0,600));
  throw error;
} finally {
  await browser.close();
  await rm(dir, {recursive:true, force:true});
}
