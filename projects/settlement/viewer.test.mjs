import { expect, test } from 'bun:test';
import { buildSettlementViewer } from './viewer.mjs';

test('packages generated props and producer catalog for offline inspection', async () => {
  const html = await buildSettlementViewer({ assets: [
    { id: 'run-1', assetId: 'crate', label: 'Crate', family: 'market', status: 'generated', glb: Uint8Array.from([0, 1, 255]), downloads: { model: 'assets/0/model.glb', recipe: 'assets/0/recipe.json' } },
    { id: 'catalog:bed', label: 'Bed', family: 'dressing', status: 'executable' },
  ] });
  expect(html).toContain('AAH/');
  expect(html).toContain('assets/0/model.glb');
  expect(html).toContain('catalog:bed');
  expect(html).toContain('Grid spacing: 1 metre');
  expect(html).toContain('<summary>Materials</summary>');
  expect(html).not.toMatch(/<script[^>]+src=/);
});
