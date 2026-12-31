// The three worked examples of the surface and mesh techniques on Studio's pinned producers and Blender: their maps,
// trim bounds, shading, wind weights and proxies as delivered, and the Blender round trip of their graphs.
//
//   ASSET_TOOLING_BLENDER=/abs/blender heavy --gpu bun test ./test/stock-techniques.integration.ts
import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { graphFromList } from '../projects/geometry/catalog.ts';
import { openProject } from '../projects/geometry/project.ts';
import { buildAssemblies } from '../projects/geometry/stock-build.ts';
import { techniqueExamples } from '../projects/geometry/steampunk/techniques.ts';
import { parseGlb, accessor, scalars } from './geometry-glb.ts';

const root = resolve(import.meta.dir, '..');
const assets = resolve(process.env.GEOMETRY_ASSET_TOOLING ?? join(root, '.producers/asset-tooling'));

test('The technique examples deliver their maps, trim bounds, shading, wind weights and proxies, and stay editable in Blender', async () => {
  const output = await mkdtemp(join(tmpdir(), 'techniques-'));
  try {
    const { finishStock } = await import(join(assets, 'scripts/finish-stock.ts'));
    const project = await openProject({ out: join(output, 'studio'), 'producer-cache': process.env.GAME_PARTS_CACHE }, root);
    const parts = techniqueExamples();
    // The palette section has every group of Asset Tooling's adapters/blender/geometry_nodes/techniques.py and no other.
    const palette = project.catalog.templates.filter(t => t.category === 'Surface and mesh techniques').map(t => t.label).sort();
    expect(palette).toEqual(['Box Projection UV', 'Edge Wear', 'Metal Oxidation', 'Rain Streaks', 'Raised Trim', 'Remove Hidden Faces',
      'Smooth By Angle', 'Soot Deposits', 'Surface Scratches', 'Surface Sides', 'Trim Sheet UV', 'Warning Decal', 'Wind Weights']);
    await buildAssemblies({ parts, selected: new Set(), project, output, assets, spec: { overrides: {} }, finishStock });

    const model = (id: string, role: string) => Bun.file(join(output, 'models', id, role + '.glb'));
    /** The one primitive of a delivered model, which has `count` triangles and none of the build's working attributes. */
    async function inspect(id: string, role: string, count: number) {
      const glb = parseGlb(await model(id, role).bytes());
      const primitive = glb.json.meshes[0]!.primitives[0]!;
      expect(accessor(glb, primitive.indices!)).toHaveLength(count * 3);
      expect(Object.keys(primitive.attributes).filter(key => key.startsWith('_stock_'))).toEqual([]);
      return { glb, primitive };
    }
    /** A display model, which also has baked maps: its attributes by name and its surface layers. */
    async function display(id: string, count: number) {
      const { glb, primitive } = await inspect(id, 'display', count);
      const material = glb.json.materials![primitive.material!]!;
      expect(material.normalTexture).toBeDefined();
      expect(material.pbrMetallicRoughness.baseColorTexture).toBeDefined();
      return {
        read: (key: string) => accessor(glb, primitive.attributes[key]!),
        weights: (key: string) => scalars(glb, primitive.attributes[key]!),
        layers: material.extras?.stockLayers,
      };
    }

    const panel = await display('service-panel', 10);
    expect(panel.layers).toEqual({ rain: .63, soot: .34, trim: .87, warning: 1 });
    expect(panel.read('TEXCOORD_0').some(([u, v]) => u === 1 && v === 0)).toBe(true);
    const sleeve = await display('copper-sleeve', 96);
    expect(sleeve.layers).toEqual({ wear: .8, oxidation: .92, scratches: .86 });
    expect(sleeve.read('TEXCOORD_0').every(([, v]) => v! > .25 && v! < .8)).toBe(true);
    expect(sleeve.read('NORMAL').some(([x, y]) => x === 1 && y === 0)).toBe(true);
    for (const id of ['service-panel', 'copper-sleeve']) await inspect(id, 'collision', 12);

    // The reed bends from a fixed base to a free tip and has no collision proxy.
    const reed = await display('reed-blade', 12);
    expect(await model('reed-blade', 'collision').exists()).toBe(false);
    expect([...new Set(reed.weights('_BEND'))].sort()).toEqual([0, 1]);
    expect(Math.abs(Math.max(...reed.weights('_FLUTTER')) - .48)).toBeLessThan(1e-5);
    const phases = reed.weights('_GUST_PHASE');
    expect(phases.length).toBeGreaterThan(0);
    expect(phases.filter(value => Math.abs(value - .34) >= 1e-5)).toEqual([]);

    for (const part of parts) {
      const file = graphFromList(part, project.catalog);
      const exported = await project.blend!.write(project.compile(JSON.stringify(file)));
      expect(exported.mode).toBe('procedural');
      const imported = await project.blend!.read(exported.bytes);
      expect(imported.mode).toBe('procedural');
      const graph = imported.files[0]!.document;
      for (const node of file.document.nodes) {
        const restored = graph.nodes.find(n => n.id === node.id)!;
        expect(restored.kind).toBe(node.kind);
        for (const [key, value] of Object.entries(node.data!)) {
          if (typeof value === 'number') expect(Math.abs((restored.data![key] as number) - value)).toBeLessThan(1e-5);
        }
      }
      expect(graph.edges).toHaveLength(file.document.edges.length);
    }
  } finally {
    await rm(output, { recursive: true, force: true });
  }
}, 900_000);
