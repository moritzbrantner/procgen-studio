// The linked stock build on Studio's real producers and Blender: what a second build reuses, and what a shared change,
// a surface override and a damaged export each make it do again.
//
//   ASSET_TOOLING_BLENDER=/abs/blender heavy --gpu bun test ./test/stock-build.integration.ts
import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildAssemblies } from '../projects/geometry/stock-build.ts';
import { linkFamilies, expandFamilies } from '../projects/geometry/stock-families.ts';
import { openProject } from '../projects/geometry/project.ts';
import { stockKit } from '../projects/geometry/steampunk/kit.ts';

const root = resolve(import.meta.dir, '..');
const assets = resolve(process.env.GEOMETRY_ASSET_TOOLING ?? join(root, '.producers/asset-tooling'));

test('A linked build reuses what is unchanged, rebuilds a shared change, refinishes an override and repairs an export', async () => {
  const output = await mkdtemp(join(tmpdir(), 'stock-build-'));
  try {
    const { finishStock } = await import(join(assets, 'scripts/finish-stock.ts'));
    const project = await openProject({ out: join(output, 'studio'), 'producer-cache': process.env.GAME_PARTS_CACHE }, root);
    const lists = stockKit().filter(item => ['sash', 'dark-sash'].includes(item.id));
    lists.push(await Bun.file(join(root, 'projects/geometry/game-parts/crusader.list.json')).json());
    const library = linkFamilies(lists);
    const spec: { overrides: Record<string, { weather: number }> } = { overrides: {} };
    /** Builds the three assemblies, checks what the build did with each, and returns their runs. */
    const build = async (expected: string) => {
      const report = await buildAssemblies({ parts: expandFamilies(library), selected: new Set(), project, output, assets, spec, finishStock });
      expect<string[]>(report.map(item => item.action)).toEqual(expected.split(' '));
      return report.map(item => item.run);
    };

    const initial = await build('built built built');
    // A local override and a moved instance change no shared definition.
    const sill = library.assemblies[1]!.instances.find(n => library.definitions[n.definition]!.label === 'Sill')!;
    const definition = library.definitions[sill.definition]!;
    sill.overrides = { tile: definition.settings.tile ?? 1 };
    sill.x += 20;
    expect(await build('reused reused reused')).toEqual(initial);

    // The shared sill changes: only the assembly that still inherits it is built again.
    definition.settings.tile = 1.55;
    definition.revision++;
    const changed = await build('built reused reused');
    expect(changed[0]).not.toBe(initial[0]);
    expect(changed.slice(1)).toEqual(initial.slice(1));

    // A surface override keeps the run and finishes it again.
    spec.overrides.crusader = { weather: 0.8 };
    expect(await build('reused reused refinished')).toEqual(changed);

    // A damaged export is finished again from the same run, with the bytes it had.
    const display = join(output, 'models/crusader/display.glb');
    const bytes = await Bun.file(display).bytes();
    await Bun.write(display, 'damaged');
    expect(await build('reused reused refinished')).toEqual(changed);
    expect(Buffer.compare(await Bun.file(display).bytes(), bytes)).toBe(0);
    expect(await build('reused reused reused')).toEqual(changed);
  } finally {
    await rm(output, { recursive: true, force: true });
  }
}, 900_000);
