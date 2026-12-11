// Run explicitly with Bun, Chromium, the built Workflow Editor and Runner, Asset Tooling and the pinned Blender:
//
//   PLAYWRIGHT_MODULE=/abs/playwright/index.mjs GEOMETRY_ASSET_TOOLING=/abs/asset-tooling \
//     ASSET_TOOLING_BLENDER=/abs/blender [GEOMETRY_SCREENSHOTS=/abs/dir] bun test/geometry.browser.mjs
//
// Shows the library groups in the palette, adds one, edits Curve to Mesh's radius in the inspector, saves and runs the
// graph, selects nodes to inspect a curve and a point cloud in the 3D viewer, downloads an output with its receipt,
// reruns from the cache, opens a graph saved against an older interface and replays the saved file headlessly.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { openProject } from '../projects/geometry/project.mjs';
import { serveStudio } from '../src/server.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const studio = resolve(import.meta.dir, '..');
const assets = resolve(process.env.GEOMETRY_ASSET_TOOLING ?? '../asset-tooling');
const shots = process.env.GEOMETRY_SCREENSHOTS;
const out = await mkdtemp(join(tmpdir(), 'geometry-browser-'));
const project = await openProject({ out, 'asset-tooling': assets }, studio);
const initial = await project.compile(await readFile(project.workflow, 'utf8'));
const server = serveStudio(project, initial.file, 0);
if (shots) await mkdir(shots, { recursive: true });
const shoot = (page, name, options = {}) => shots && page.screenshot({ path: join(shots, name), ...options });
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const url = path => new URL(path, server.url).href;

/** Pixels of a screenshot close to an RGB colour, counted in the page (no image library needed). */
async function countColour(page, png, [r, g, b], tolerance = 40) {
  return page.evaluate(async ({ data, r, g, b, tolerance }) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + data;
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (Math.abs(pixels[i] - r) + Math.abs(pixels[i + 1] - g) + Math.abs(pixels[i + 2] - b) < tolerance) count += 1;
    }
    return count;
  }, { data: Buffer.from(png).toString('base64'), r, g, b, tolerance });
}

async function finished(page, id) {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    const state = await (await page.request.get(url(`/api/runs/${id}`))).json();
    if (state.status !== 'running') return state;
    await page.waitForTimeout(500);
  }
  throw new Error('The run did not finish');
}

let browser;
try {
  browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, acceptDownloads: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url('/studio'));
  const nodes = page.locator('[data-slot=workflow-node-select]');

  // The palette lists every supported group of the library, built from its interfaces.
  await page.getByRole('button', { name: 'Expand node palette' }).click();
  const library = page.getByRole('region', { name: 'Geometry Nodes library' });
  const groups = await library.locator('[data-slot=workflow-node-select]').evaluateAll(items => items.map(item => item.getAttribute('aria-label')));
  assert.deepEqual(groups, project.catalog.groups.map(group => group.name));
  assert.deepEqual(groups, ['Scatter on Surface', 'Curve to Mesh', 'Boolean Cut']);
  await shoot(page, 'geometry-palette.png');
  // Adding a group from the palette gives a node with the group's ports and default values.
  const before = await nodes.count();
  await library.getByRole('button', { name: 'Scatter on Surface', exact: true }).click();
  assert.equal(await nodes.count(), before + 1);
  let download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save workflow' }).click();
  const added = join(out, 'added.workflow.json');
  await (await download).saveAs(added);
  const scatters = JSON.parse(await readFile(added, 'utf8')).document.nodes.filter(node => node.kind === 'geometry-nodes.group.scatter-on-surface');
  assert.equal(scatters.length, 2);
  const fresh = scatters.find(node => node.id !== 'scatter');
  assert.deepEqual(fresh.inputs.map(port => [port.label, port.badge]), [['Surface', 'geometry'], ['Density', 'float'], ['Seed', 'integer'],
    ['Instance', 'geometry'], ['Instance Scale', 'float'], ['Align to Normal', 'boolean']]);
  assert.deepEqual(fresh.outputs.map(port => port.label), ['Points', 'Instances']);
  assert.equal(fresh.data.density, 10);
  assert.equal(fresh.data.$library.sha256, project.catalog.library.sha256);

  // The inspector edits a group input; the saved graph carries it.
  await page.goto(url('/studio'));
  await page.getByRole('button', { name: 'Curve to Mesh', exact: true }).first().click();
  const radius = page.getByRole('spinbutton', { name: /^Radius/ });
  assert.equal(await radius.inputValue(), '0.25');
  await radius.fill('0.2');
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await radius.scrollIntoViewIfNeeded();
  await shoot(page, 'geometry-inspector.png');
  download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save workflow' }).click();
  const saved = join(out, 'authored.workflow.json');
  await (await download).saveAs(saved);
  assert.equal(JSON.parse(await readFile(saved, 'utf8')).document.nodes.find(node => node.id === 'tube').data.radius, 0.2);

  // Run, then select nodes to inspect their geometry.
  let started = page.waitForResponse(response => response.url().endsWith('/api/runs') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Run workflow' }).click();
  const { id } = await (await started).json();
  const first = await finished(page, id);
  assert.equal(first.status, 'succeeded', first.error);
  assert.equal(first.events.filter(event => /cache miss, ran in Blender 5\.3\.0/.test(event)).length, 3);
  await page.getByRole('link', { name: 'Inspect geometry' }).waitFor();
  const manifest = JSON.parse(await readFile(join(out, 'runs', id, 'geometry.json'), 'utf8'));
  assert.deepEqual(manifest.nodes.find(node => node.id === 'tube').request.values, { Radius: 0.2, Resolution: 16, 'Fill Caps': true });

  await page.getByRole('button', { name: 'Arch curve', exact: true }).first().click();
  const archLink = page.getByRole('link', { name: 'Inspect the selected node in 3D: Arch curve' });
  const archHref = await archLink.getAttribute('href');
  assert.ok(archHref.endsWith(`/runs/${id}/explore.html#node=arch`), archHref);
  await page.getByText('Run events', { exact: false }).click();
  await shoot(page, 'geometry-studio-run.png');

  const viewer = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  viewer.on('pageerror', error => errors.push(error.message));
  await viewer.goto(archHref);
  await viewer.getByRole('heading', { name: 'Arch curve', exact: true }).waitFor();
  await viewer.getByText('Geometry: 1 curve (7 control points)').waitFor();
  await viewer.waitForTimeout(500);
  const curveShot = await viewer.locator('#viewport').screenshot();
  if (shots) await writeFile(join(shots, 'geometry-viewer-curve.png'), curveShot);
  const curvePixels = await countColour(viewer, curveShot, [0x1f, 0x5f, 0xbf]);
  assert.ok(curvePixels > 150, `the curve is drawn as a line: ${curvePixels} curve-coloured pixels`);

  await viewer.goto(url(`/runs/${id}/explore.html#node=scatter`));
  await viewer.getByRole('heading', { name: 'Scatter on Surface', exact: true }).waitFor();
  const scatter = manifest.nodes.find(node => node.id === 'scatter');
  await viewer.getByText(`Points: point cloud: ${scatter.outputs[0].summary.pointCloud.count} points`).waitFor();
  await viewer.waitForTimeout(500);
  const pointShot = await viewer.locator('#viewport').screenshot();
  if (shots) await writeFile(join(shots, 'geometry-viewer-points.png'), pointShot);
  const pointPixels = await countColour(viewer, pointShot, [0xc2, 0x41, 0x0c]);
  assert.ok(pointPixels > 100, `the points are drawn: ${pointPixels} point-coloured pixels`);
  await shoot(viewer, 'geometry-viewer.png');
  // The viewer's downloads are the run's verified files.
  for (const [name, ref] of [['Points GLB', scatter.outputs[0].glb], ['Points sidecar', scatter.outputs[0].sidecar], ['Receipt', scatter.receipt]]) {
    const href = await viewer.getByRole('link', { name, exact: true }).getAttribute('href');
    const response = await viewer.request.get(new URL(href, viewer.url()).href);
    assert.equal(response.status(), 200, name);
    assert.equal(sha256(await response.body()), ref.sha256, name);
  }
  await viewer.goto(url(`/runs/${id}/explore.html#node=cut`));
  await viewer.getByRole('heading', { name: 'Boolean Cut', exact: true }).waitFor();
  await viewer.waitForTimeout(500);
  await shoot(viewer, 'geometry-viewer-mesh.png');

  // The same graph again: every group node is reused from the cache.
  await page.bringToFront();
  started = page.waitForResponse(response => response.url().endsWith('/api/runs') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Run workflow' }).click();
  const second = await finished(page, (await (await started).json()).id);
  assert.equal(second.status, 'succeeded', second.error);
  assert.equal(second.events.filter(event => /cache hit, reused the cached result/.test(event)).length, 3);

  // A graph saved before Curve to Mesh gained Fill Caps, against another library digest: reported on opening, refused on running.
  const older = JSON.parse(await readFile(saved, 'utf8'));
  const tube = older.document.nodes.find(node => node.id === 'tube');
  tube.inputs = tube.inputs.filter(port => port.id !== 'fill_caps');
  tube.data.$library = { ...tube.data.$library, sha256: '0'.repeat(64) };
  const olderPath = join(out, 'older.workflow.json');
  await writeFile(olderPath, JSON.stringify(older));
  await page.locator('input[aria-label="Workflow file"]').setInputFiles(olderPath);
  const review = page.getByRole('alert', { name: 'Library review' });
  await review.waitFor();
  const reviewText = await review.textContent();
  assert.match(reviewText, /Curve to Mesh \(tube\): the library group's interface changed since this graph was saved: input 'Fill Caps' \(boolean, default false\) was added/);
  assert.match(reviewText, /saved against asset-tooling\.geometry-nodes v1 \(000000000000\)/);
  await page.getByRole('button', { name: 'Run workflow' }).click();
  // The run is refused by the server with the same review (the error paragraph, not the review list).
  await page.locator('p[role=alert]').filter({ hasText: "Curve to Mesh (tube): the library group's interface changed" }).waitFor();
  await shoot(page, 'geometry-drift.png');
  assert.equal(JSON.parse(await readFile(olderPath, 'utf8')).document.nodes.find(node => node.id === 'tube').data.fill_caps, true);

  // The saved file replays headlessly to the same geometry.
  const replay = Bun.spawn([process.execPath, 'src/cli.mjs', 'bake', '--project', 'projects/geometry/project.mjs', '--asset-tooling', assets,
    '--out', out, '--workflow', saved], { cwd: studio, stderr: 'pipe', stdout: 'pipe' });
  assert.equal(await replay.exited, 0, await new Response(replay.stderr).text());
  const replayed = JSON.parse(await readFile(join(out, 'runs', basename((await new Response(replay.stdout).text()).trim()), 'geometry.json'), 'utf8'));
  const digests = run => run.nodes.flatMap(node => node.outputs.map(output => [node.id, output.socket, output.glb.sha256, output.sidecar?.sha256]));
  assert.deepEqual(digests(replayed), digests(manifest));
  assert.deepEqual(errors, []);
  console.log(`Verified the palette (${groups.length} groups), an inspector edit, run ${id} (3 Blender runs), a cached rerun, ` +
    `the curve (${curvePixels} px) and points (${pointPixels} px) in the viewer, drift reporting and a headless replay.`);
} finally {
  await browser?.close();
  server.stop(true);
  await rm(out, { recursive: true, force: true });
}
