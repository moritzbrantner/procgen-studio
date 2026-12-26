// Run explicitly with Studio's real producers and Blender available.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildAssemblies } from '../projects/geometry/stock-build.mjs';
import { linkFamilies, expandFamilies } from '../projects/geometry/stock-families.mjs';
import { openProject } from '../projects/geometry/project.mjs';

const root = resolve(import.meta.dir, '..');
const output = await mkdtemp(join(tmpdir(), 'stock-build-'));
const assets = resolve(process.env.GEOMETRY_ASSET_TOOLING ?? '.producers/asset-tooling');
const { finishStock } = await import(join(assets, 'scripts/finish-stock.ts'));
try {
  const project = await openProject({ out: join(output, 'studio'), 'producer-cache': process.env.GAME_PARTS_CACHE }, root);
  const recipes = Bun.spawnSync(['python3', '-B', join(root, 'projects/geometry/steampunk/kit.py')]);
  assert.equal(recipes.exitCode, 0);
  const lists = JSON.parse(recipes.stdout.toString()).filter(item => ['sash', 'dark-sash'].includes(item.id));
  lists.push(await Bun.file(join(root, 'projects/geometry/game-parts/crusader.list.json')).json());
  const library = linkFamilies(lists);
  const spec = { overrides: {} };
  const build = async expected => {
    const report = await buildAssemblies({ parts: expandFamilies(library), selected: new Set(), project, output, assets, spec, finishStock });
    assert.deepEqual(report.map(item => item.action), expected.split(' '));
    return report.map(item => item.run);
  };
  const initial = await build('built built built');
  const sill = library.assemblies[1].instances.find(n => library.definitions[n.definition].label === 'Sill');
  const definition = library.definitions[sill.definition];
  sill.overrides = { tile: definition.settings.tile ?? 1 };
  sill.x += 20;
  assert.deepEqual(await build('reused reused reused'), initial);
  definition.settings.tile = 1.55;
  definition.revision++;
  const changed = await build('built reused reused');
  assert.notEqual(changed[0], initial[0]);
  assert.deepEqual(changed.slice(1), initial.slice(1));
  spec.overrides.crusader = { weather: 0.8 };
  assert.deepEqual(await build('reused reused refinished'), changed);
  const display = join(output, 'models/crusader/display.glb');
  const bytes = await Bun.file(display).bytes();
  await Bun.write(display, 'damaged');
  assert.deepEqual(await build('reused reused refinished'), changed);
  assert.deepEqual(await Bun.file(display).bytes(), bytes);
  assert.deepEqual(await build('reused reused reused'), changed);
  console.log('Verified warm reuse, shared change, protected override, material change and repair');
} finally {
  await rm(output, {recursive: true, force: true});
}
