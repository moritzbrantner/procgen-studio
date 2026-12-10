import { test, expect } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildAuthor } from './author.mjs';

const editor = resolve(process.env.WORKFLOW_EDITOR_TEST_DIR ?? '../workflow-editor');

test('project adapter builds a self-contained editor and safely embeds workflow data', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'procgen-author-'));
  try {
    const catalog = join(dir, 'catalog.ts');
    await writeFile(catalog, 'export const nodeKinds = []; export const nodeTemplates = []; export const upgradeDocument = value => value;');
    const render = await buildAuthor({ editor, catalog, project: { title: '<Farm & field>', saveName: 'farm.json' } });
    const html = render({ document: { nodes: [], edges: [], note: '</script><script>bad()</script>' } });
    expect(html).toContain('<title>&lt;Farm &amp; field&gt;</title>');
    expect(html).toContain('\\u003c/script>\\u003cscript>bad()');
    expect(html).not.toContain('</script><script>bad()');
    expect(html).toContain('id="third-party-licenses"');
  } finally { await rm(dir, { recursive: true, force: true }); }
});
