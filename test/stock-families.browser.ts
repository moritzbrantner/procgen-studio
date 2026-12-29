// Run with the same Playwright and producer setup as geometry.browser.ts.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { stockKit } from '../projects/geometry/steampunk/kit.ts';
import { techniqueExamples } from '../projects/geometry/steampunk/techniques.ts';
import { openProject } from '../projects/geometry/project.ts';
import { linkFamilies, expandFamilies } from '../projects/geometry/stock-families.ts';
import { graphFromList } from '../projects/geometry/catalog.ts';

const { chromium }: typeof import('playwright-core') = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const studio = resolve(import.meta.dir, '..');
const dir = await mkdtemp(join(tmpdir(), 'stock-browser-'));
const shots = process.env.FAMILY_SCREENSHOTS;
const project = await openProject({ out: dir, 'producer-cache': process.env.GAME_PARTS_CACHE }, studio);
const parts = stockKit().filter(item => ['sash', 'dark-sash', 'townhouse'].includes(item.id));
const linked = linkFamilies(parts);
const path = join(dir, 'families.json');
await Bun.write(path, JSON.stringify(linked));
const pageFile = join(dir, 'studio.html');
await Bun.write(pageFile, project.author(linked));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors: string[] = [];
page.on('pageerror', e => errors.push(e.message));
page.setDefaultTimeout(5000);
try {
  await page.goto(pathToFileURL(pageFile).href);
  assert.equal(await page.getByLabel('Linked assembly').inputValue(), parts[0]!.id);
  await page.getByLabel('Workflow file').setInputFiles(path);
  const choose = page.getByLabel('Linked assembly');
  await choose.selectOption('sash');
  const click = (name: string) => page.getByRole('button', { name, exact: true }).first().click();
  const canvas = page.locator('[data-slot=workflow-builder-surface]').first();
  const top = async () => (await canvas.boundingBox())!.y;
  const initialTop = await top();
  await click('Sash window');
  await click('Focus Sash window');
  await click('Sill');
  await click('Focus Sill');
  if (shots) {
    await mkdir(shots, { recursive: true });
    await page.screenshot({path:join(shots,'after.png')});
  }
  await click('Sill');
  const finish = page.getByRole('combobox', {name:'Finish',exact:true});
  assert.equal(await finish.inputValue(), '21');
  const size = page.getByRole('spinbutton',{name:'Size X',exact:true});
  assert.ok(Number(await size.inputValue()) > 0);
  if (shots) await page.screenshot({path:join(shots,'fields.png')});
  await click('Favorite nodes');
  await click('Star Cut Stock');
  await page.keyboard.press('Escape');
  await finish.selectOption({label:'Copper'});
  const offset = page.getByRole('spinbutton',{name:'Centre Y',exact:true});
  await offset.fill('-0.125');
  await offset.press('Enter');
  await click('Apply');
  await page.locator('.r077-selection').getByText('Copper').waitFor();
  const tile = page.getByRole('spinbutton', { name: 'Sill · Tile', exact: true });
  await tile.fill('1.5');
  await tile.press('Enter');
  if (shots) {
    await mkdir(shots, { recursive: true });
    await page.screenshot({path: join(shots, 'nested.png')});
  }
  assert.ok(await top() <= 116, 'Two compact rows above the graph');
  assert.equal(await top(), initialTop, 'Focusing a shared definition must not displace the canvas');
  await click('Apply shared edits');
  await choose.selectOption('dark-sash');
  assert.equal(await tile.inputValue(), '1.5');
  await tile.fill('2');
  await tile.press('Enter');
  const download = page.waitForEvent('download');
  await click('Save library');
  const saved = await Bun.file(await (await download).path()).json();
  const expanded = expandFamilies(saved);
  const values = Object.fromEntries(expanded.map(item => [item.id, item.nodes.find(n => n.label === 'Sill')!.settings!.tile]));
  const shared = expanded.find(item => item.id === 'sash')!.nodes.find(n => n.label === 'Sill')!;
  assert.equal((shared.settings!.centre as number[])[1], -.125);
  assert.equal(shared.settings!.finish, 10);
  assert.deepEqual(values, {sash: 1.5, 'dark-sash': 2, townhouse: 1.5});
  for (const part of expanded) project.compile(JSON.stringify(graphFromList(part, project.catalog)));
  await Bun.write(path, JSON.stringify(linkFamilies(techniqueExamples())));
  await page.getByLabel('Workflow file').setInputFiles(path);
  await click('Browse');
  await page.getByRole('searchbox', {name:'Search assemblies and parts'}).fill('Warning Decal');
  await page.locator('#assembly-browser button').first().click();
  assert.equal(await choose.inputValue(), 'service-panel');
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
  const panel = expandFamilies(await Bun.file(await (await edited).path()).json()).find(p => p.id === 'service-panel')!;
  assert.equal(panel.nodes.find(n => n.group === 'Warning Decal')!.settings!.strength, .76);
  project.compile(JSON.stringify(graphFromList(panel, project.catalog)));
  await page.getByLabel('Workflow file').setInputFiles({
    name:'saved.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(saved)),
  });
  await choose.selectOption('sash');
  await click('Sill');
  assert.equal(await finish.inputValue(), '10');
  assert.equal(await offset.inputValue(), '-0.125');
  await canvas.focus();
  await page.keyboard.press('Tab');
  const search = page.getByRole('dialog', { name: 'Add node' });
  await search.waitFor();
  await page.keyboard.press('Escape');
  await search.waitFor({state:'hidden'});
  await canvas.focus();
  await page.keyboard.press('Shift+Space');
  await page.getByText('Exit focus · Esc').waitFor();
  assert.ok(await top() < 15);
  await page.keyboard.press('Escape');
  await page.getByText('Exit focus · Esc').waitFor({state:'hidden'});
  assert.equal(await top(), initialTop);
  const splitter = page.getByRole('separator', { name: 'Resize Node palette' });
  const panelEdge = async () => {
    await page.evaluate(() => Promise.all(document.getAnimations().filter(a => a instanceof CSSTransition).map(a => a.finished.catch(() => {}))));
    return (await splitter.boundingBox())!.x;
  };
  const start = await panelEdge();
  await splitter.press('ArrowRight');
  await page.waitForFunction(([el, x]) => el!.getBoundingClientRect().x > x, [await splitter.elementHandle(), start] as const);
  const resized = await panelEdge();
  assert.ok(resized > start);
  await click('Hide Node palette');
  await page.waitForFunction(() => Object.keys(localStorage).some(k => k.startsWith('studio:workspace:') &&
    JSON.parse(localStorage[k]).palette.minimized));
  await page.reload();
  await click('Show Node palette');
  assert.equal(await panelEdge(), resized);
  await click('Hide Node palette');
  await click('Favorite nodes');
  const nodes = page.locator('[data-slot=workflow-builder-node]');
  const before = await nodes.count();
  await click('Add Cut Stock');
  await nodes.nth(before).waitFor({state:'attached'});
  assert.equal(await nodes.count(), before + 1);
  await page.setViewportSize({width:390,height:800});
  await click('Workflow ▾');
  assert.ok(await page.getByRole('button',{name:'Save library'}).isVisible());
  await click('Browse');
  await page.getByRole('searchbox', { name: 'Search assemblies and parts' }).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#assembly-browser').waitFor({state:'hidden'});
  await page.locator('#workflow-actions').waitFor({state:'hidden'});
  assert.ok(await top() <= 116);
  assert.equal(await page.evaluate(() => document.body.scrollWidth),390);
  if (shots) await page.screenshot({path:join(shots,'mobile.png')});
  assert.deepEqual(errors, []);
  console.log('Recompiled shared and local edits', values);
} catch (error) {
  console.error(errors, (await page.locator('body').innerText()).slice(0,600));
  throw error;
} finally {
  await browser.close();
  await rm(dir, {recursive:true, force:true});
}
