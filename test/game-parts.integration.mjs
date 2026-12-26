// Run with the stock family in GEOMETRY_ASSET_TOOLING and its Blender.
import { expect, test } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openProject } from '../projects/geometry/project.mjs';
import { bounds, glbTriangles, parseGlb } from './geometry-glb.mjs';

const root = resolve(import.meta.dir, '..');
const read = async path => JSON.parse(await readFile(path, 'utf8'));
const assets = process.env.GEOMETRY_ASSET_TOOLING ?? join(root, '.producers/asset-tooling');

test('Stock assemblies keep the display, contact and combat surfaces separate', async () => {
  const out = await mkdtemp(join(tmpdir(), 'parts-'));
  try {
    const project = await openProject({ out, 'producer-cache': process.env.GAME_PARTS_CACHE ?? join(out, 'cache') }, root);
    async function bake(game, change = () => {}) {
      const file = await read(join(root, 'projects/geometry/game-parts', game + '.workflow.json'));
      change(file.document);
      const dir = await project.bake(project.compile(JSON.stringify(file)), crypto.randomUUID());
      const target = join(dir, 'finished');
      const result = Bun.spawnSync(['bun', join(assets, 'scripts/finish-stock.ts'), dir, target]);
      if (result.exitCode) throw new Error(result.stderr.toString());
      const parts = {};
      for (const { role, path } of (await read(join(target, 'parts.json'))).files) {
        const bytes = await readFile(join(target, path));
        const triangles = glbTriangles(bytes);
        if (role === 'display') {
          expect(triangles.length).toBeLessThanOrEqual(512);
          const { json } = parseGlb(bytes);
          for (const p of json.meshes[0].primitives) {
            expect(p.attributes.TEXCOORD_0).toBeDefined();
            expect(p.attributes.TANGENT).toBeDefined();
            const material = json.materials[p.material];
            expect(material.normalTexture.index).toBeDefined();
            expect(material.pbrMetallicRoughness.baseColorTexture.index).toBeDefined();
          }
        } else expect(triangles.length).toBe(12);
        parts[role] = { ...bounds(triangles.flat()), triangles: triangles.length };
      }
      expect(parts.collision).toBeDefined();
      return parts;
    }
    const sword = await bake('crusader');
    expect(sword.hit.max[1]).toBeCloseTo(.86, 4);
    expect(sword.hit.min[1]).toBeCloseTo(.076, 4);
    expect(sword.collision.max[0]).toBeCloseTo(.095, 4);
    const ram = await bake('siege');
    expect(ram.hit.min[2]).toBeCloseTo(2.95, 4);
    expect(ram.hit.max[2]).toBeCloseTo(3.3, 4);
    expect(ram.hurt.max[2]).toBeLessThan(ram.hit.min[2]);
    const drum = await bake('dustline');
    expect(drum.hurt.max[1]).toBeCloseTo(.9, 4);
    expect(drum.collision.max[0]).toBeGreaterThan(drum.hurt.max[0]);
    for (const game of ['household', 'railhead', 'shade', 'race-master']) {
      const parts = await bake(game);
      expect(Object.keys(parts)).toEqual(['display', 'collision']);
    }
    const shelves = await bake('household');
    expect(await bake('household')).toEqual(shelves);
    const shorter = await bake('household', graph => {
      for (const node of graph.nodes) if (['shelf-row', 'trim-row'].includes(node.id)) node.data.count = 4;
    });
    expect(shorter.display.triangles).toBe(shelves.display.triangles - 48);
    expect(shorter.collision).toEqual(shelves.collision);
    // Negative control. A guard wired to Hit must miss the tip.
    const wrong = await bake('crusader', graph => {
      graph.edges.find(edge => edge.targetNodeId === 'hit').sourceNodeId = 'guard';
    });
    expect(wrong.hit.max[1]).toBeLessThan(.08);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
}, 900000);
