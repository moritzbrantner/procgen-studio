import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { decorateViewer, decorateWorkflow, renderLoader } from '../scripts/pages.ts';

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
