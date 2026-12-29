import { test, expect } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildAuthor } from './author.ts';
import { pinnedCheckout } from './producers.ts';

const editor = resolve(process.env.WORKFLOW_EDITOR_TEST_DIR ?? pinnedCheckout('workflow-editor'));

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

test('a project can derive its catalog from producer data and import local templates', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'procgen-catalog-'));
  try {
    const catalog = join(dir, 'catalog.ts');
    await writeFile(catalog, "export const example = {kind:'producer.derived-template'};");
    const render = await buildAuthor({ editor, catalog, catalogSource: `
      import { example } from './catalog.ts';
      export const nodeTemplates = [example];
      export const nodeKinds = nodeTemplates.map(node => node.kind);
      export const upgradeDocument = value => value;` });
    expect(render({ document: { nodes: [], edges: [] } })).toContain('producer.derived-template');
    await expect(buildAuthor({ editor, catalogSource: {} as string })).rejects.toThrow('Catalog source');
  } finally { await rm(dir, { recursive: true, force: true }); }
});
