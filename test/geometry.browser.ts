// Run explicitly with Bun, Chromium, the built Workflow Editor and Runner, Asset Tooling and the pinned Blender:
//
//   PLAYWRIGHT_MODULE=/abs/playwright/index.mjs GEOMETRY_ASSET_TOOLING=/abs/asset-tooling \
//     ASSET_TOOLING_BLENDER=/abs/blender [GEOMETRY_SCREENSHOTS=/abs/dir] bun test/geometry.browser.ts
//
// Shows the library groups in the palette, adds one, refuses a connection whose geometry kinds do not fit, edits Curve
// to Mesh's radius in the inspector, saves and runs the graph, selects nodes to inspect a curve and a point cloud in the
// 3D viewer, downloads an output with its receipt, reruns from the cache, opens a graph saved against an older
// interface and one saved before geometry ports had kinds, and replays the saved file headlessly.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { openProject } from '../projects/geometry/project.ts';
import { serveStudio } from '../src/server.ts';
import { pinnedCheckout } from '../src/producers.ts';
import type { Locator, Page } from 'playwright-core';
import type { SavedFile, SavedGraph, SavedRun } from './graph.ts';

const { chromium }: typeof import('playwright-core') = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const studio = resolve(import.meta.dir, '..');
const assets = resolve(process.env.GEOMETRY_ASSET_TOOLING ?? pinnedCheckout('asset-tooling'));
const shots = process.env.GEOMETRY_SCREENSHOTS;
const out = await mkdtemp(join(tmpdir(), 'geometry-browser-'));
const project = await openProject({ out, 'asset-tooling': assets }, studio);
const initial = await project.compile(await readFile(project.workflow, 'utf8'));
const server = serveStudio(project, initial.file, 0);
if (shots) await mkdir(shots, { recursive: true });
const shoot = (page: Page, name: string, options = {}) => shots && page.screenshot({ path: join(shots, name), ...options });
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const url = (path: string) => new URL(path, server.url).href;

/** Pixels of a screenshot close to an RGB colour, counted in the page (no image library needed). */
async function countColour(page: Page, png: Uint8Array, [r, g, b]: [red: number, green: number, blue: number], tolerance = 40) {
  return page.evaluate(async ({ data, r, g, b, tolerance }) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + data;
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (Math.abs(pixels[i]! - r) + Math.abs(pixels[i + 1]! - g) + Math.abs(pixels[i + 2]! - b) < tolerance) count += 1;
    }
    return count;
  }, { data: Buffer.from(png).toString('base64'), r, g, b, tolerance });
}

async function finished(page: Page, id: string) {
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
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url('/studio'));
  const nodes = page.locator('[data-slot=workflow-node-select]');

  // The palette lists every supported group of the library, built from its interfaces.
  const palette = page.getByRole('region', { name: 'Node palette', exact: true });
  const canvas = page.locator('[data-slot=workbench-canvas]');
  const dock = await palette.boundingBox();
  assert.ok(dock && dock.x + dock.width <= (await canvas.boundingBox())!.x + 1);
  await page.getByRole('button', { name: 'Hide Node palette' }).click();
  assert.ok(!(await palette.isVisible()));
  await page.getByRole('button', { name: 'Show Node palette' }).click();
  const library = page.getByRole('region', { name: 'Geometry Nodes library' });
  const groups = await library.locator('.r077-template > span:not(.sr-only)').allTextContents();
  const sources = page.getByRole('region', { name: 'World assets' });
  const world = await sources.locator('.r077-template > span:not(.sr-only)').allTextContents();
  const operations = await page.getByRole('region', { name: 'Mesh operations' }).locator('.r077-template > span:not(.sr-only)').allTextContents();
  const otherGroups = [];
  for (const name of ['Materials','Surface and mesh techniques']) {
    const labels = await page.getByRole('region', {name,exact:true}).locator('.r077-template > span:not(.sr-only)').allTextContents();
    assert.deepEqual(labels, project.catalog.templates.filter(t => t.category === name).map(t => t.label));
    otherGroups.push(...labels);
  }
  assert.deepEqual([...groups, ...world, ...operations, ...otherGroups].sort(), project.catalog.groups.map(group => group.name).sort());
  // Each section shows the producer's steps of its kind, in the producer's order. A fixed list here went stale with
  // every group the library gained, so the sections are checked against the catalog and by one known member each.
  const section = (name: string) => project.catalog.templates.filter(item => item.category === name).map(item => item.label);
  assert.deepEqual(operations, section('Mesh operations'));
  assert.deepEqual(groups, section('Geometry Nodes library'));
  assert.deepEqual(world, section('World assets'));
  assert.ok(operations.includes('Bake Maps') && operations.includes('Pack Atlas'));
  assert.ok(world.includes('MTree') && !groups.includes('MTree'));
  assert.ok(groups.includes('Terrain') && groups.includes('Boulder') && groups.includes('Street Sweep'));
  await shoot(page, 'geometry-palette.png');
  // Both landscapes use the same editable graph and the producer's typed input contract.
  for (const name of ['limestone-cliffs', 'mesa-scree']) {
    await page.locator('input[aria-label="Workflow file"]').setInputFiles(join(studio, 'projects/geometry', name + '.workflow.json'));
    const field = page.locator('[data-slot=workflow-builder-node][data-node-id="rock-field"]');
    await field.waitFor();
    assert.equal(await nodes.count(), 3);
    assert.equal(await field.getByRole('spinbutton').count(), 7);
    assert.equal(await page.locator('[data-slot=workflow-builder-edge]').count(), 2);
    assert.equal(await page.getByRole('alert', { name: 'Library review' }).count(), 0);
    await shoot(page, 'geometry-' + name + '.png');
  }
  // The groups and the mesh operations are nodes of one graph.
  await page.locator('input[aria-label="Workflow file"]').setInputFiles(join(studio, 'projects/geometry/baked-cliffs.workflow.json'));
  await page.locator('[data-slot=workflow-builder-node][data-node-id="baked"]').waitFor();
  assert.equal(await nodes.count(), 5);
  assert.equal(await page.locator('[data-slot=workflow-builder-edge]').count(), 5);
  assert.equal(await page.getByRole('alert', { name: 'Library review' }).count(), 0);
  await shoot(page, 'geometry-baked-cliffs.png');
  await page.locator('input[aria-label="Workflow file"]').setInputFiles(join(studio, 'projects/geometry/limestone-outcrop.workflow.json'));
  await page.locator('[data-slot=workflow-builder-node][data-node-id="checked"]').waitFor();
  assert.equal(await nodes.count(), 6);
  assert.equal(await page.locator('[data-slot=workflow-builder-edge]').count(), 9);
  assert.equal(await page.getByRole('alert', { name: 'Library review' }).count(), 0);
  await shoot(page, 'geometry-limestone-outcrop.png');
  await page.goto(url('/studio'));
  // Exercise actual hit targets before hovering or selecting a node.
  const nodeById = (id: string) => page.locator(`[data-slot=workflow-builder-node][data-node-id="${id}"]`);
  const spiral = nodeById('spiral');
  const sweep = nodeById('tube');
  const title = (node: Locator) => node.locator('[data-slot=workflow-node-select]');
  const start = await spiral.boundingBox();
  assert.equal(start!.height, 178);
  const collapse = spiral.getByRole('button', { name: 'Minimize Spiral' });
  assert.ok(await collapse.evaluate(button => button.checkVisibility({ checkOpacity: true })),
    'Spiral should offer collapse before hover or selection');
  const turns = spiral.getByRole('spinbutton', { name: 'Spiral · Turns' });
  const originalTurns = await turns.inputValue();
  await turns.fill('5');
  await turns.press('Enter');
  await collapse.click();
  assert.ok((await spiral.boundingBox())!.height < start!.height / 2);
  assert.equal(await turns.count(), 0);
  assert.ok(await spiral.getByRole('button', { name: 'Start Spiral Curve' }).isVisible());
  await page.mouse.move(5, 5);
  const inputs = spiral.getByRole('button', { name: 'Spiral · 5 inputs' });
  assert.equal(await inputs.innerText(), '5');
  const choices = spiral.getByRole('group', { name: 'Spiral · 5 inputs' });
  assert.ok(!(await choices.isVisible()));
  await shoot(page, 'geometry-collapsed.png');
  await inputs.hover();
  await choices.waitFor();
  assert.equal(await choices.getByRole('button').count(), 5);
  assert.deepEqual(await choices.getByRole('button').evaluateAll(items => items.map(button =>
    button.getAttribute('aria-label'))), ['Start Radius', 'End Radius', 'Turns', 'Height', 'Resolution']
      .map(label => 'Connect to Spiral ' + label));
  assert.deepEqual(await choices.locator('small').allTextContents(), ['float', 'float', 'float', 'float', 'integer']);
  assert.ok(await choices.getByRole('button').evaluateAll(items =>
    items.every(item => item.querySelector('span')!.getBoundingClientRect().width >= 10)));
  await shoot(page, 'geometry-sockets.png');
  await page.keyboard.press('Escape');
  await choices.waitFor({ state: 'hidden', timeout: 3000 });
  await spiral.getByRole('button', { name: 'Expand Spiral' }).click();
  assert.deepEqual(await spiral.boundingBox(), start);
  assert.equal(await turns.inputValue(), '5');
  await turns.fill(originalTurns);
  await turns.press('Enter');

  await title(spiral).click();
  await title(sweep).click({ modifiers: ['Shift'] });
  await page.keyboard.press('ControlOrMeta+g');
  // The editor draws a group on its graph canvas: one frame, whose members leave the page while it is collapsed
  // (workflow-editor's group-collapse.e2e.spec.ts). The older `workflow-group` frame of its own is gone.
  const group = page.locator('[data-slot=workflow-builder-group]');
  await group.waitFor({ timeout: 3000 });
  await page.getByRole('button', { name: 'Collapse Group 1', exact: true }).click();
  await page.locator('[data-slot=workflow-builder-group][data-collapsed=true]').waitFor({ timeout: 3000 });
  for (const member of [spiral, sweep]) assert.equal(await member.count(), 0);
  assert.ok(await title(nodeById('cut')).isVisible());
  await page.getByRole('button', { name: 'Expand Group 1', exact: true }).click();
  await title(spiral).waitFor({ timeout: 3000 });
  await page.getByRole('button', { name: 'Open Group 1 group menu', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Ungroup', exact: true }).click();
  await group.waitFor({ state: 'detached', timeout: 3000 });
  for (const member of [spiral, sweep]) assert.ok(await title(member).isVisible());
  assert.equal(await turns.inputValue(), originalTurns);
  const search = palette.getByLabel('Search node palette');
  await search.fill('no-such-group');
  assert.equal(await palette.locator('.r077-template').count(), 0);
  await search.fill('Scatter on Surface');
  // Descriptions are searchable too. Restrict to the producer kind for an exact match.
  const matches = await library.locator('.r077-template').allTextContents();
  assert.ok(matches.some(text => text.includes('Add Scatter on Surface')));
  assert.ok(matches.every(text => /scatter on surface/i.test(text)));
  await search.fill('geometry-nodes.group.scatter-on-surface');
  assert.equal(await library.locator('.r077-template').count(), 1);
  assert.equal(await library.getByRole('button', { name: 'Add Spiral' }).count(), 0);
  // Adding a group from the palette gives a node with the group's ports and default values.
  const before = await nodes.count();
  await library.getByRole('button', { name: 'Add Scatter on Surface', exact: true }).click();
  assert.equal(await nodes.count(), before + 1);
  let download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save workflow' }).click();
  const added = join(out, 'added.workflow.json');
  await (await download).saveAs(added);
  const authored: SavedGraph = JSON.parse(await readFile(added, 'utf8')).document;
  assert.equal(authored.groups?.length ?? 0, 0);
  const endpoints = (edges: SavedGraph['edges']) => edges.map(({ id, sourceNodeId, sourcePortId, targetNodeId, targetPortId }) =>
    [id, sourceNodeId, sourcePortId, targetNodeId, targetPortId]);
  assert.deepEqual(endpoints(authored.edges), endpoints(JSON.parse(await readFile(project.workflow, 'utf8')).document.edges));
  const scatters = authored.nodes.filter(node => node.kind === 'geometry-nodes.group.scatter-on-surface');
  assert.equal(scatters.length, 2);
  const fresh = scatters.find(node => node.id !== 'scatter')!;
  assert.deepEqual(fresh.inputs.map(port => [port.label, port.badge]), [['Surface', 'geometry · mesh'], ['Density', 'float'], ['Seed', 'integer'],
    ['Instance', 'geometry · mesh'], ['Instance Scale', 'float'], ['Align to Normal', 'boolean']]);
  assert.deepEqual(fresh.outputs.map(port => [port.label, port.badge]), [['Points', 'geometry · points'], ['Instances', 'geometry · instances']]);

  // The editor refuses a connection whose kinds do not fit: the port menu of Boolean Cut's mesh output lists Curve to
  // Mesh's curve input as disabled with the reason, choosing it adds no edge, and a mesh input is offered.
  await page.goto(url('/studio'));
  const edgesBefore = await page.locator('[data-slot=workflow-edge], [data-edge-id]').count();
  const meshOutput = page.locator("[data-slot='workflow-builder-node'][data-node-id='cut'] [data-slot='workflow-node-port'][data-port-direction='output'][data-port-id='mesh']");
  await meshOutput.click({ button: 'right' });
  const menu = page.locator("[data-slot='workflow-port-connection-menu']");
  await menu.waitFor();
  const intoCurve = menu.getByRole('menuitem', { name: 'Curve to Mesh Curve', exact: true });
  assert.equal(await intoCurve.getAttribute('aria-disabled'), 'true');
  const refusal = (await intoCurve.textContent())!;
  assert.match(refusal, /curve/i, refusal);
  const intoInstance = menu.getByRole('menuitem', { name: 'Scatter on Surface Instance', exact: true });
  assert.equal(await intoInstance.getAttribute('aria-disabled'), 'false');
  await shoot(page, 'geometry-refused-connection.png');
  await intoCurve.click({ force: true });
  await page.keyboard.press('Escape');
  // Dragging the same connection on the canvas is refused too.
  const curveInput = page.locator("[data-slot='workflow-builder-node'][data-node-id='tube'] [data-slot='workflow-node-port'][data-port-direction='input'][data-port-id='curve']");
  const centre = async (locator: Locator) => { const box = (await locator.boundingBox())!; return [box.x + box.width / 2, box.y + box.height / 2] as const; };
  const [fromX, fromY] = await centre(meshOutput), [toX, toY] = await centre(curveInput);
  await page.mouse.move(fromX, fromY);
  await page.mouse.down();
  await page.mouse.move((fromX + toX) / 2, (fromY + toY) / 2, { steps: 8 });
  await page.mouse.move(toX, toY, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const announced = (await page.locator('[data-slot=workflow-workbench-announcer]').textContent()) ?? '';
  download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save workflow' }).click();
  const refusedPath = join(out, 'refused.workflow.json');
  await (await download).saveAs(refusedPath);
  const refusedEdges: SavedGraph['edges'] = JSON.parse(await readFile(refusedPath, 'utf8')).document.edges;
  assert.deepEqual(refusedEdges.map(edge => edge.id), (JSON.parse(await readFile(project.workflow, 'utf8')) as SavedFile).document.edges.map(edge => edge.id));
  assert.equal(await page.locator('[data-slot=workflow-edge], [data-edge-id]').count(), edgesBefore);
  console.log(`Refused connection: menu reason «${refusal.trim().slice(0, 160)}»; drag announcement «${announced.trim()}»`);
  assert.equal(fresh.data.density, 10);
  assert.equal(fresh.data.$library.sha256, project.catalog.library.sha256);

  // The inspector edits a group input; the saved graph carries it.
  await page.goto(url('/studio'));
  const starter = page.getByLabel('Cutter block · Geometry', { exact: true });
  await starter.click();
  await page.getByRole('option', { name: /^Arch curve/ }).click();
  assert.match(await starter.innerText(), /Arch curve/);
  await starter.click();
  await page.getByRole('option', { name: /^Cutter block/ }).click();
  await page.getByRole('button', { name: 'Curve to Mesh', exact: true }).first().click();
  const inlineRadius = page.getByRole('spinbutton', { name: 'Curve to Mesh · Radius', exact: true });
  assert.ok(await inlineRadius.isVisible(), 'Radius must be editable directly on the node');
  const radius = page.getByRole('spinbutton', { name: /^Radius/ });
  assert.equal(await radius.inputValue(), '0.25');
  const tubeNode = page.locator('[data-slot=workflow-builder-node][data-node-id=tube]');
  // nodeSize in projects/geometry/place.ts computes this box and Spiral's height above: change them together.
  assert.equal((await tubeNode.boundingBox())!.width, 264);
  assert.equal((await tubeNode.boundingBox())!.height, 152);
  const headers = await page.locator('[data-slot=workflow-node-header]').evaluateAll(items =>
    items.map(item => getComputedStyle(item).backgroundColor));
  assert.ok(new Set(headers).size >= 3, 'different kinds need distinct header colors');
  const resolution = page.getByRole('spinbutton', { name: 'Curve to Mesh · Resolution' });
  await resolution.fill('4.25');
  await resolution.press('Enter');
  assert.equal(await resolution.inputValue(), '16');
  const position = await tubeNode.boundingBox();
  await inlineRadius.fill('0.45');
  await inlineRadius.press('Escape');
  assert.equal(await inlineRadius.inputValue(), '0.25');
  await inlineRadius.fill('0.375');
  await inlineRadius.press('Enter');
  assert.equal(await radius.inputValue(), '0.375');
  assert.deepEqual(await tubeNode.boundingBox(), position);
  const caps = page.getByRole('checkbox', { name: 'Curve to Mesh · Fill Caps' });
  const initialCaps = await caps.isChecked();
  await caps.click();
  assert.equal(await caps.isChecked(), !initialCaps);
  await caps.click();
  const portNames = tubeNode.locator('[data-slot=workflow-node-port-label]');
  assert.equal(await portNames.count(), 5);
  const clipped = await portNames.evaluateAll(labels =>
    labels.filter(label => label.scrollWidth > label.clientWidth).map(label => label.textContent));
  assert.deepEqual(clipped, []);
  const details = page.getByRole('button', { name: 'Node details', exact: true });
  assert.equal(await details.getAttribute('aria-expanded'), 'false');
  await details.click();
  assert.ok(await page.getByLabel('X', { exact: true }).isVisible());
  await details.click();
  await radius.fill('0.2');
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  assert.equal(await inlineRadius.inputValue(), '0.2');
  await radius.scrollIntoViewIfNeeded();
  await shoot(page, 'geometry-inspector.png');
  download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save workflow' }).click();
  const saved = join(out, 'authored.workflow.json');
  await (await download).saveAs(saved);
  assert.equal((JSON.parse(await readFile(saved, 'utf8')) as SavedFile).document.nodes.find(node => node.id === 'tube')!.data.radius, 0.2);

  // Run, then select nodes to inspect their geometry.
  let started = page.waitForResponse(response => response.url().endsWith('/api/runs') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Run workflow' }).click();
  const { id } = await (await started).json();
  const first = await finished(page, id);
  assert.equal(first.status, 'succeeded', first.error);
  assert.equal(first.events.filter((event: string) => /cache miss, ran in Blender 5\.3\.0/.test(event)).length, 5);
  await page.getByRole('link', { name: 'Inspect geometry' }).waitFor();
  const manifest: SavedRun = JSON.parse(await readFile(join(out, 'runs', id, 'geometry.json'), 'utf8'));
  assert.deepEqual(manifest.nodes.find(node => node.id === 'tube')!.request.values, { Radius: 0.2, Resolution: 16, 'Fill Caps': true });

  await page.getByRole('button', { name: 'Spiral', exact: true }).first().click();
  const spiralLink = page.getByRole('link', { name: 'Inspect the selected node in 3D: Spiral' });
  const spiralHref = (await spiralLink.getAttribute('href'))!;
  assert.ok(spiralHref.endsWith(`/runs/${id}/explore.html#node=spiral`), spiralHref);
  await page.getByRole('button', {name:'Results',exact:true}).click();
  await page.getByText('Run events', { exact: false }).click();
  await shoot(page, 'geometry-studio-run.png');

  const viewer = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  viewer.on('pageerror', error => errors.push(error.message));
  await viewer.goto(spiralHref);
  await viewer.getByRole('heading', { name: 'Spiral', exact: true }).waitFor();
  await viewer.getByText('Curve: 1 curve (65 control points)').waitFor();
  await viewer.waitForTimeout(500);
  const curveShot = await viewer.locator('#viewport').screenshot();
  if (shots) await writeFile(join(shots, 'geometry-viewer-curve.png'), curveShot);
  const curvePixels = await countColour(viewer, curveShot, [0x1f, 0x5f, 0xbf]);
  assert.ok(curvePixels > 150, `the curve is drawn as a line: ${curvePixels} curve-coloured pixels`);

  await viewer.goto(url(`/runs/${id}/explore.html#node=scatter`));
  await viewer.getByRole('heading', { name: 'Scatter on Surface', exact: true }).waitFor();
  const scatter = manifest.nodes.find(node => node.id === 'scatter')!;
  await viewer.getByText(`Points: point cloud: ${scatter.outputs[0]!.summary.pointCloud.count} points`).waitFor();
  await viewer.waitForTimeout(500);
  const pointShot = await viewer.locator('#viewport').screenshot();
  if (shots) await writeFile(join(shots, 'geometry-viewer-points.png'), pointShot);
  const pointPixels = await countColour(viewer, pointShot, [0xc2, 0x41, 0x0c]);
  assert.ok(pointPixels > 100, `the points are drawn: ${pointPixels} point-coloured pixels`);
  await shoot(viewer, 'geometry-viewer.png');
  // The viewer's downloads are the run's verified files.
  for (const [name, ref] of [['Points GLB', scatter.outputs[0]!.glb], ['Points sidecar', scatter.outputs[0]!.sidecar], ['Receipt', scatter.receipt]] as const) {
    const href = (await viewer.getByRole('link', { name, exact: true }).getAttribute('href'))!;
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
  assert.equal(second.events.filter((event: string) => /cache hit, reused the cached result/.test(event)).length, 5);

  // A graph saved before Curve to Mesh gained Fill Caps, against another library digest: reported on opening, refused on running.
  const older: SavedFile = JSON.parse(await readFile(saved, 'utf8'));
  const tube = older.document.nodes.find(node => node.id === 'tube')!;
  tube.inputs = tube.inputs.filter(port => port.id !== 'fill_caps');
  tube.data.$library = { ...tube.data.$library, sha256: '0'.repeat(64), digest: '0'.repeat(64) };
  const olderPath = join(out, 'older.workflow.json');
  await writeFile(olderPath, JSON.stringify(older));
  await page.locator('input[aria-label="Workflow file"]').setInputFiles(olderPath);
  const review = page.getByRole('alert', { name: 'Library review' });
  await review.waitFor();
  const reviewText = (await review.textContent())!;
  assert.match(reviewText, /Curve to Mesh \(tube\): the library group's interface changed since this graph was saved: input 'Fill Caps' \(boolean, default false\) was added/);
  assert.match(reviewText, /saved against asset-tooling\.geometry-nodes v1 \(000000000000\)/);
  await page.getByRole('button', { name: 'Run workflow' }).click();
  // The run is refused by the server with the same review (the error paragraph, not the review list).
  await page.locator('p[role=alert]').filter({ hasText: "Curve to Mesh (tube): the library group's interface changed" }).waitFor();
  await shoot(page, 'geometry-drift.png');
  assert.equal((JSON.parse(await readFile(olderPath, 'utf8')) as SavedFile).document.nodes.find(node => node.id === 'tube')!.data.fill_caps, true);

  // A graph saved before geometry ports had kinds opens with its ports typed and a notice, not as a changed interface,
  // and runs.
  await page.locator('input[aria-label="Workflow file"]').setInputFiles(join(studio, 'projects/geometry/fixtures/untyped.workflow.json'));
  await page.getByRole('alert', { name: 'Library review' }).filter({ hasText: 'saved before geometry ports had kinds' }).waitFor();
  const untypedReview = (await page.getByRole('alert', { name: 'Library review' }).textContent())!;
  assert.equal(untypedReview.match(/saved before geometry ports had kinds/g)!.length, 5);
  assert.doesNotMatch(untypedReview, /interface changed/);
  await shoot(page, 'geometry-untyped-notice.png');
  download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save workflow' }).click();
  const typedPath = join(out, 'typed.workflow.json');
  await (await download).saveAs(typedPath);
  const typedTube = (JSON.parse(await readFile(typedPath, 'utf8')) as SavedFile).document.nodes.find(node => node.id === 'tube')!;
  assert.deepEqual([typedTube.inputs[0]!.badge, typedTube.outputs[0]!.badge], ['geometry · curve', 'geometry · mesh']);
  started = page.waitForResponse(response => response.url().endsWith('/api/runs') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Run workflow' }).click();
  const legacy = await finished(page, (await (await started).json()).id);
  assert.equal(legacy.status, 'succeeded', legacy.error);
  // The editor sends the typed graph, so the server sees only the older library digest, and no interface change.
  assert.equal(legacy.events.filter((event: string) => event.startsWith('Library: ') && event.includes("The group's interface is unchanged")).length, 3);
  assert.equal(legacy.events.filter((event: string) => event.includes('interface changed')).length, 0);

  // The saved file replays headlessly to the same geometry.
  const replay = Bun.spawn([process.execPath, 'src/cli.ts', 'bake', '--project', 'projects/geometry/project.ts', '--asset-tooling', assets,
    '--out', out, '--workflow', saved], { cwd: studio, stderr: 'pipe', stdout: 'pipe' });
  assert.equal(await replay.exited, 0, await new Response(replay.stderr).text());
  const replayed: SavedRun = JSON.parse(await readFile(join(out, 'runs', basename((await new Response(replay.stdout).text()).trim()), 'geometry.json'), 'utf8'));
  const digests = (run: SavedRun) => run.nodes.flatMap(node => node.outputs.map(output => [node.id, output.socket, output.glb.sha256, output.sidecar?.sha256]));
  assert.deepEqual(digests(replayed), digests(manifest));
  assert.deepEqual(errors, []);
  console.log(`Verified the palette (${groups.length} groups), an inspector edit, run ${id} (5 Blender runs), a refused connection, a cached rerun, ` +
    `the curve (${curvePixels} px) and points (${pointPixels} px) in the viewer, drift reporting, an untyped graph typed on opening and a headless replay.`);
} finally {
  await browser?.close();
  server.stop(true);
  await rm(out, { recursive: true, force: true });
}
