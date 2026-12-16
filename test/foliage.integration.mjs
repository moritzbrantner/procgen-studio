// Explicit acceptance against the fetched runtime kits and the actual editor/runner.
import { expect, test } from 'bun:test';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openProject } from '../projects/foliage/project.mjs';
import { readKit } from '../projects/foliage/kit.mjs';

const root = resolve(import.meta.dir, '..');
const kits = resolve(root, '../worldgen/apps/web-three/public/kits');

test('kit workflows retain the exact collision and levels, and reject changed output', async () => {
  const out = await mkdtemp(join(tmpdir(), 'foliage-'));
  try {
    const project = await openProject({ out }, root);
    async function run(path) {
      const id = crypto.randomUUID();
      const compiled = project.compile(await Bun.file(path).text());
      const dir = await project.bake(compiled, id);
      expect((await project.completed(id)).status).toBe('succeeded');
      const { products } = await Bun.file(join(dir, 'workflow.receipt.json')).json();
      return { id, dir, products };
    }
    const a = await run(project.workflow), repeat = await run(project.workflow);
    expect(a.products).toEqual(repeat.products);
    expect(a.products.map(p => p.collisionTriangles)).toEqual([128, 0, 0, 0, 0]);
    expect(a.products[0].levels.map(level => level.triangles)).toEqual([8561, 2857, 551, 8]);
    const b = await run(join(root, 'projects/foliage/undergrowth.workflow.json'));
    expect(b.products.map(p => p.key)).toEqual(['woodland-bushes.kit.hazel-2', 'ivy.kit.curtain', 'moss.kit.edge-drape']);
    expect(b.products[0].levels[0].sha256).not.toEqual(a.products[1].levels[0].sha256);
    const file = await Bun.file(project.workflow).json();
    file.document.edges.pop();
    expect(() => project.compile(JSON.stringify(file))).toThrow('Connect every asset');
    await Bun.write(join(a.dir, 'explore.html'), 'changed');
    await expect(project.completed(a.id)).rejects.toThrow('Changed inspection output');
  } finally { await rm(out, { recursive: true, force: true }); }
}, 30000);

test('rejects invalid collision indices and a modified LOD from real kit copies', async () => {
  const out = await mkdtemp(join(tmpdir(), 'foliage-kit-'));
  try {
    const tree = join(kits, 'greyhaven-trees');
    const data = await Bun.file(join(tree, 'descriptor.json')).json();
    data.assets[0].collisionMesh.triangles[0][0] = -1;
    await Bun.write(join(out, 'descriptor.json'), JSON.stringify(data));
    await cp(join(tree, 'manifest.json'), join(out, 'manifest.json'));
    await expect(readKit(out)).rejects.toThrow('Invalid collision mesh');
    await cp(join(kits, 'ivy'), out, { recursive: true });
    const [entry] = await readKit(out);
    await Bun.write(join(out, 'scenes', entry.key, 'lod2.gltf'), '{}');
    await expect(entry.load({})).rejects.toThrow('Changed kit payload');
  } finally { await rm(out, { recursive: true, force: true }); }
});
