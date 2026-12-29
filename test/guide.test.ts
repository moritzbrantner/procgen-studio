import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { parseGuide, checkPaths, renderGuide } from '../scripts/guide.ts';
import { matches } from '../site/guide/search.ts';

const root = join(import.meta.dir, '..');
const guide = parseGuide(await Bun.file(join(root, 'docs/domain/world-building.md')).text());

test('symptom searches find the owning workflow and evidence', () => {
  for (const [query, source] of [
    ['BARK inverted', 'asset-tooling/scripts/verify-tree-winding.ts'],
    ['lake   edges', 'worldgen/docs/river-surfaces.md'],
    ['LOD popping', 'worldgen/crates/worldgen-scene/src/transition.rs'],
    ['one owner', 'worldgen/crates/worldgen-core/src/surface.rs'],
  ] as const) {
    const found = guide.topics.filter(t => matches(t.title, query));
    expect(found).toHaveLength(1);
    expect(found[0]!.paths).toContain(source);
  }
  expect(matches('inverted bark', 'inverted lake')).toBeFalse();
});

test('each topic has a linkable disclosure and the local workflows exist', async () => {
  const page = await renderGuide(guide);
  for (const { id, title } of guide.topics) {
    expect(page).toContain(`<details id="${id}"`);
    expect(page).toContain(`<summary>${Bun.escapeHTML(title)}</summary>`);
    expect(page).toContain(`href="#${id}"`);
  }
  const local = guide.topics.flatMap(t => t.paths).filter(p => p.startsWith('procgen-studio/'));
  const paths = local.map(path => path.slice('procgen-studio/'.length));
  expect(checkPaths([{ paths }], root)).toBeGreaterThan(0);
});

test('missing files, duplicate links and topics without checks fail visibly', () => {
  expect(checkPaths([{ paths: ['README.md#setup'] }], root)).toBe(1);
  expect(() => checkPaths([{ paths: ['missing.workflow.json'] }], root)).toThrow('missing.workflow.json');
  const topic = '## Example\n**Check** [kit](https://github.com/moritzbrantner/worldgen/blob/main/README.md)\n';
  expect(() => parseGuide(topic + topic)).toThrow('duplicate');
  expect(() => parseGuide(topic.replace('**Check**', ''))).toThrow('Missing check');
});

test('issue links open on GitHub and cannot replace a local source check', async () => {
  const issue = 'https://github.com/moritzbrantner/worldgen/issues/244';
  const text = '## Example\n**Check** [tracking issue](' + issue + ')';
  expect(() => parseGuide(text)).toThrow('Missing check or source');
  const guide = parseGuide(text + ' [source](https://github.com/moritzbrantner/worldgen/blob/main/README.md)');
  expect(guide.topics[0]!.paths).toEqual(['worldgen/README.md']);
  expect(await renderGuide(guide)).toContain('href="' + issue + '"');
});
