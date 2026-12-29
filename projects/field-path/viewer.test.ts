import { expect, test } from 'bun:test';
import { buildLayoutViewer } from './viewer.ts';

test('embeds the composed image with the grid, pins and replay inputs', () => {
  const html = buildLayoutViewer({ png: Uint8Array.from([137, 80, 78, 71]), layout: {
    width: 2, height: 1, size: 64, variant: 'farm-track', seed: '9007199254740991', grid: [['path.0100', 'path.0001']],
    pins: [{ x: 1, y: 0, tile: 'path.0001' }], stats: { attempts: 1, failedAttempts: 0, observations: 1, propagationSteps: 12, removals: 0 },
    evaluation: { connections: 1, mismatches: [], openEdges: [] },
    kernel: { sha256: 'ab'.repeat(32), revision: 'cd'.repeat(20), dirty: false }, producer: { revision: '<script>', dirty: true },
  } });
  expect(html).toContain('src="data:image/png;base64,iVBORw=="');
  expect(html).toContain('width="128" height="64"');
  expect(html).toContain('<td class="pin">path.0001</td>');
  expect(html).toContain('path.0001 at (1, 0)');
  expect(html).toContain('seed 9007199254740991');
  expect(html).toContain('1 path connections, 0 mismatches, 0 open edges');
  expect(html).toContain('rust-kernels cdcdcdcdcdcd');
  expect(html).toContain('Asset Tooling &lt;script&gt; (modified)');
  expect(html).not.toContain('<script>Asset');
  expect(html).not.toMatch(/<script[^>]+src=/);
  expect(html).toContain('Show tile codes');
});
