// Run explicitly with Bun and the built producer, editor, runner and Chromium.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { openProject } from '../projects/settlement/project.ts';
import { serveStudio } from '../src/server.ts';
import { pinnedCheckout } from '../src/producers.ts';

const { chromium }: typeof import('playwright-core') = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const studio = resolve(import.meta.dir, '..');
const assets = resolve(process.env.SETTLEMENT_ASSET_TOOLING ?? pinnedCheckout('asset-tooling'));
const out = await mkdtemp(join(tmpdir(), 'settlement-browser-'));
const project = await openProject({ out, 'asset-tooling': assets }, studio);
const initial = await project.compile(await readFile(project.workflow, 'utf8'));
const server = serveStudio(project, initial.file, 0);
let browser;
try {
  browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(new URL('/studio', server.url).href);
  await page.getByRole('button', { name: 'Vegetable Bed', exact: true }).click();
  const seed = page.getByRole('spinbutton', { name: /^crop seed/i });
  assert.equal(await seed.inputValue(), '1402');
  await seed.fill('81');
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  const save = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save workflow' }).click();
  const saved = join(out, 'authored.workflow.json');
  await (await save).saveAs(saved);
  const started = page.waitForResponse(r => r.url().endsWith('/api/runs') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Run workflow' }).click();
  const { id } = await (await started).json();
  await page.getByRole('link', { name: 'Inspect generated props' }).waitFor({ timeout: 240_000 });
  await page.getByText('Generated assets (3)', { exact: true }).click();
  const manifest = await Bun.file(join(out, 'runs', id, 'workflow.receipt.json')).json();
  const measured = new Map();
  for (const product of manifest.products) {
    for (const [role, suffix] of Object.entries({ archive: '', model: ' GLB', recipe: ' recipe', descriptor: ' descriptor', provenance: ' provenance' })) {
      const transfer = page.waitForEvent('download');
      await page.getByRole('link', { name: 'Download ' + product.key + suffix, exact: true }).click();
      const bytes = await readFile(await (await transfer).path());
      const hash = createHash('sha256').update(bytes).digest('hex');
      assert.equal(hash, product.files[role].sha256);
      measured.set(product.key + '/' + role, hash);
      if (role === 'recipe' && product.assetId === 'vegetable-bed') assert.equal(JSON.parse(bytes.toString()).cropSeed, 81);
    }
  }
  assert.equal(measured.size, 15);
  const gallery = await browser.newPage();
  gallery.on('pageerror', error => errors.push(error.message));
  await gallery.goto(new URL('/runs/' + id + '/explore.html', server.url).href);
  for (const title of ['Crate', 'Bench', 'Vegetable Bed']) {
    await gallery.getByRole('button', { name: new RegExp('^' + title + '.*generated', 'i') }).click();
    await gallery.waitForFunction(() => document.getElementById('scale')!.textContent!.includes('W × H × D'));
  }
  const replay = Bun.spawn([process.execPath, 'src/cli.ts', 'bake', '--project', 'projects/settlement/project.ts',
    '--asset-tooling', assets, '--out', out, '--workflow', saved], { cwd: studio, stderr: 'inherit', stdout: 'pipe' });
  assert.equal(await replay.exited, 0);
  const replayId = basename((await new Response(replay.stdout).text()).trim());
  const rerun = await Bun.file(join(out, 'runs', replayId, 'workflow.receipt.json')).json();
  assert.equal(rerun.products.length, manifest.products.length);
  for (const product of rerun.products) {
    assert.equal(product.generation.reused, 1);
    for (const [role, file] of Object.entries<{ path: string }>(product.files)) {
      if (role === 'lineage') continue;
      const bytes = await readFile(join(out, 'runs', replayId, file.path));
      assert.equal(createHash('sha256').update(bytes).digest('hex'), measured.get(product.key + '/' + role));
    }
  }
  assert.deepEqual(errors, []);
  console.log('Verified three textured models, 15 browser downloads and their headless replay.');
} finally {
  await browser?.close();
  server.stop(true);
  await rm(out, { recursive: true, force: true });
}
