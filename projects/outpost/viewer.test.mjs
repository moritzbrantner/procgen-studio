import { expect, test } from 'bun:test';
import { buildHouseViewer } from './viewer.mjs';

test('packages the model and existing plan for offline viewing', async () => {
  const html = await buildHouseViewer({ glb: Uint8Array.from([0, 1, 2, 255]), planHtml: '<h1>Plan & layout</h1>', plan: { porch: { side: 'left' }, items: [{ key: 'outpost.kit.roof' }] }, request: { variant: 'gable-house', set: { entryProfile: 'recessed', flooring: 'planks' } } });
  expect(html).toContain('AAEC/w==');
  expect(html).toContain('&lt;h1&gt;Plan &amp; layout&lt;/h1&gt;');
  expect(html).toContain('gable-house · recessed entry · planks floor');
  expect(html).toContain('Permission is hereby granted');
  expect(html).toContain('three.js authors');
  expect(html).toContain('Download GLB');
  expect(html).toContain('outpost.kit.roof');
  expect(html).toContain('Hide roof');
  expect(html).toContain('Floor plan');
  expect(html).not.toMatch(/<script[^>]+src=/);
});
