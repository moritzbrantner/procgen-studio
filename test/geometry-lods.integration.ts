// Explicit producer acceptance. Uses the real Geometry adapter, Blender and Asset Tooling.
import { expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openProject } from '../projects/geometry/project.ts';
import { glbTriangles } from './geometry-glb.ts';

test('a reusable LOD bake follows graph edits and verifies every packaged level', async () => {
  const root = resolve(import.meta.dir, '..');
  const out = await mkdtemp(join(tmpdir(), 'geometry-lods-'));
  try {
    const project = await openProject({ out, lods: true }, root);
    const graph = await Bun.file(join(root, 'projects/geometry/street.workflow.json')).json();
    async function run() {
      const id = crypto.randomUUID();
      const dir = await project.bake(project.compile(JSON.stringify(graph)), id);
      const kit = join(dir, 'lods');
      const manifest = await Bun.file(join(kit, 'manifest.json')).json();
      const raw = await Bun.file(join(dir, 'manifest.json')).json();
      expect(manifest.assets).toHaveLength(4);
      const meshes = [];
      let previous = Infinity;
      for (const asset of manifest.assets) {
        const bytes = await readFile(join(kit, asset.path));
        if (!meshes.length) expect(bytes).toEqual(await readFile(join(dir, raw.assets[0].path)));
        const triangles = glbTriangles(bytes);
        expect(triangles.length).toBeGreaterThan(0);
        expect(triangles.length).toBeLessThanOrEqual(previous / 2);
        previous = triangles.length;
        meshes.push({ digest: new Bun.CryptoHasher('sha256').update(bytes).digest('hex'),
          width: Math.max(...triangles.flat().map(p => p[0])) - Math.min(...triangles.flat().map(p => p[0])) });
      }
      const metrics = await project.metrics(id);
      expect(metrics['Far triangles']).toBe(previous);
      expect(metrics['Kit bytes']).toBe(manifest.assets.reduce((n: number, a: { byteLength: number }) => n + a.byteLength, 0));
      return { id, meshes, far: join(kit, manifest.assets.at(-1).path) };
    }
    const original = await run();
    expect((await run()).meshes).toEqual(original.meshes);
    Object.assign(graph.document.nodes.find((n: { id: string }) => n.id === 'street-path').data, { length: 40, bend: 0 });
    const edited = await run();
    for (const [i, mesh] of edited.meshes.entries()) {
      expect(mesh.width).toBeCloseTo(40, 1);
      expect(mesh.digest).not.toEqual(original.meshes[i]!.digest);
    }
    await writeFile(edited.far, 'broken');
    await expect(project.completed(edited.id)).rejects.toThrow('Corrupt geometry run artifact');
  } finally {
    await rm(out, { recursive: true, force: true });
  }
}, 900000);
