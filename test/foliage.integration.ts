// Explicit acceptance against the fetched runtime kits and the actual editor/runner.
import { expect, test } from 'bun:test';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openProject } from '../projects/foliage/project.ts';
import { readKit } from '../projects/foliage/kit.ts';

type Product = { id: string; baseline?: unknown; key: string; generator: string; convex: boolean; collisionVertices: number; collisionTriangles: number; levels: { variant: string; sha256: string }[] };
const root = resolve(import.meta.dir, '..');
const kits = resolve(root, '../worldgen/apps/web-three/public/kits');

test('kit workflows retain the exact collision and levels, and reject changed output', async () => {
  const out = await mkdtemp(join(tmpdir(), 'foliage-'));
  try {
    const project = await openProject({ out }, root);
    async function run(path: string) {
      const id = crypto.randomUUID();
      const compiled = project.compile(await Bun.file(path).text());
      const dir = await project.bake(compiled, id);
      expect((await project.completed(id))!.status).toBe('succeeded');
      const { products }: { products: Product[] } = await Bun.file(join(dir, 'workflow.receipt.json')).json();
      return { id, dir, products };
    }
    const a = await run(project.workflow), repeat = await run(project.workflow);
    expect(a.products).toEqual(repeat.products);
    const descriptor = await Bun.file(join(kits, 'greyhaven-trees', 'descriptor.json')).json();
    const trees = await run(join(root, 'projects/foliage/trees.workflow.json'));
    expect(trees.products.map(p => p.key.split('.').at(-1))).toEqual(['oak', 'beech', 'sapling', 'birch', 'alder', 'oak-young', 'beech-young']);
    expect(trees.products[0]).toEqual(a.products[0]);
    expect(a.products.slice(1).map(p => p.collisionTriangles)).toEqual([0, 0, 0, 0]);
    for (const product of trees.products) {
      const asset = descriptor.assets.find((a: { key: string }) => a.key === product.key);
      expect(product.generator).toBe('MTree');
      expect(product.convex).toBe(true);
      expect([product.collisionVertices, product.collisionTriangles]).toEqual([12, 20]);
      expect(product.levels.map(({ sha256, ...level }) => level)).toEqual(asset.lods.levels);
      expect(product.levels.map(l => l.variant)).toEqual(['default', 'lod1', 'lod2', 'impostor']);
    }
    const b = await run(join(root, 'projects/foliage/undergrowth.workflow.json'));
    expect(b.products.map(p => p.key)).toEqual(['woodland-bushes.kit.hazel-2', 'ivy.kit.curtain', 'moss.kit.edge-drape']);
    expect(b.products[0]!.levels[0]!.sha256).not.toEqual(a.products[1]!.levels[0]!.sha256);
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
    const [entry] = await readKit(out) as [Awaited<ReturnType<typeof readKit>>[number]];
    await Bun.write(join(out, 'scenes', entry.key, 'lod2.gltf'), '{}');
    await expect(entry.load({})).rejects.toThrow('Changed kit payload');
  } finally { await rm(out, { recursive: true, force: true }); }
});

test('compare a raw producer bundle with a fetched kit and verify both inputs', async () => {
  const out = await mkdtemp(join(tmpdir(), 'foliage-compare-'));
  try {
    const baseline = join(out, 'bundle');
    await cp(join(kits, 'greyhaven-trees'), baseline, { recursive: true });
    await rm(join(baseline, 'descriptor.json'));
    const project = await openProject({ out, baseline }, root);
    const trees = project.compile(await Bun.file(join(root, 'projects/foliage/trees.workflow.json')).text());
    const dir = await project.bake(trees, crypto.randomUUID());
    const { products }: { products: Product[] } = await Bun.file(join(dir, 'workflow.receipt.json')).json();
    for (const { id, baseline: previous, ...current } of products) expect(previous).toEqual(current);

    const other = project.compile(await Bun.file(join(root, 'projects/foliage/undergrowth.workflow.json')).text());
    await expect(project.bake(other, crypto.randomUUID())).rejects.toThrow('Missing baseline asset');
    const manifest = await Bun.file(join(baseline, 'manifest.json')).json();
    const ref = manifest.assets.flatMap((asset: { attachments: unknown[] }) => asset.attachments).find((ref: { name: string }) => ref.name.endsWith('-descriptor'));
    await Bun.write(join(baseline, ref.path), '{}');
    await expect(readKit(baseline)).rejects.toThrow('Changed kit payload');
  } finally { await rm(out, { recursive: true, force: true }); }
}, 30000);
