import { expect, test } from 'bun:test';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderGallery } from '../site/gallery.ts';
import { readExample } from '../site/plans.ts';
import { checkGallery, decorateViewer, decorateWorkflow, renderLoader } from '../scripts/pages.ts';

const run = '<!doctype html><html><head><title>Raw run</title><style>a{}</style></head><body><main id="workflow-root">model $& data</main></body></html>';

test('a published run gains a way back and page details and keeps its content', () => {
  const page = decorateViewer(run, 'outpost');
  expect(page).toContain('<title>Outpost longhouse in 3D · Procgen Studio</title>');
  expect(page).not.toContain('Raw run');
  expect(page).toContain('href="../">← Procgen Studio</a>');
  expect(page).toContain('<main id="workflow-root">model $& data</main></body></html>');
  expect(() => decorateViewer('<html><body></body></html>', 'outpost')).toThrow('no title');
});

test('narrow screens get the steps of the graph from left to right', () => {
  const page = decorateWorkflow(run, 'outpost', { document: { nodes: [
    { label: 'Build <model>', x: 300, y: 0 }, { label: 'Roof', x: 0, y: 80 }, { label: 'Seed', x: 0, y: 10 },
  ] } });
  expect(page).toContain('<ul><li>Seed</li><li>Roof</li><li>Build &lt;model&gt;</li></ul>');
});

test('the loading page names the size and leaves no placeholder', async () => {
  const template = await Bun.file(join(import.meta.dir, '../site/loader.html')).text();
  const page = renderLoader(template, 'r077', { bytes: 89_497_338, transfer: 44_476_123 });
  expect(page).toContain('(44 MB)');
  expect(page).toContain("fetch('greyhaven-r077.html')");
  expect(page).not.toContain('{{');
  const frame = JSON.parse(/id="scene-frame">(.*?)<\/script>/.exec(page)![1]!);
  expect(frame.body).toContain('← Procgen Studio');
  expect(() => renderLoader('{{unknown}}', 'r077', { bytes: 1, transfer: 1 })).toThrow('unknown');
});

test('the gallery links to the map inspectors and visual studies with their own graphs', () => {
  const page = renderGallery();
  for (const id of ['worldgen', 'field-path', 'trees', 'woodland', 'badlands', 'garden', 'house', 'baked-cliffs', 'assemblies', 'forest']) {
    expect(page).toContain(`href="${id}/"`);
  }
  expect(page).toContain('href="worldgen/workflow.html"');
  expect(page).toContain('href="field-path/workflow.html"');
  expect(page).toContain('href="trees/trees.workflow.json"');
  expect(page).toContain('href="garden/workflow.html"');
  expect(page).not.toContain('href="forest/workflow.html"');
  expect(page).not.toContain('href="trees/workflow.html"');
});

const runs = join(import.meta.dir, '../site/runs');
test('the published plan pairs have different results and matching seeds', async () => {
  for (const project of ['worldgen', 'field-path'] as const) {
    const first = await readExample(project, join(runs, project));
    const other = await readExample(project, join(runs, project + '-alt'));
    expect(first.seed).not.toBe(other.seed);
    if (project === 'worldgen') {
      expect(first.html.match(/<circle class="place"/g)).toHaveLength(23);
      expect(other.html.match(/<circle class="place"/g)).toHaveLength(26);
    } else {
      const tiles = (html: string) => Array.from(html.matchAll(/<td[^>]*>(path\.\d+)<\/td>/g), match => match[1]);
      expect(tiles(first.html)).toHaveLength(30);
      expect(tiles(first.html)).not.toEqual(tiles(other.html));
      for (const view of [first, other]) {
        expect(view.html).toContain('(2, 2) path.1111 · pinned');
      }
    }
  }
});

test('mispairing a result with the other graph stops publication', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pages-layout-'));
  try {
    await cp(join(runs, 'field-path'), directory, { recursive: true });
    await cp(join(runs, 'field-path-alt/workflow.json'), join(directory, 'workflow.json'));
    await expect(readExample('field-path', directory)).rejects.toThrow('different seeds');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('a missing cover or destination fails the static build', async () => {
  const root = join(import.meta.dir, '../site');
  await checkGallery('<a href="#inspect">View</a><img src="icon.svg">', root);
  for (const broken of ['<a href="missing/">View</a>', '<img src="missing.png">']) {
    await expect(checkGallery(broken, root)).rejects.toThrow('Missing gallery target');
  }
});
