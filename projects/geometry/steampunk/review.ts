// Run matched Worldgen flights on a fresh directory. Build the viewer before invoking this.
import { join, resolve } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';

const [, , kit, output, cases, layoutPath] = process.argv;
const { WORLDGEN_VIEWER, WORLDGEN_KIT_ROOT, GEOMETRY_ASSET_TOOLING } = process.env;
if (!kit || !output || !WORLDGEN_VIEWER || !WORLDGEN_KIT_ROOT || !GEOMETRY_ASSET_TOOLING)
  throw new Error(
    'Expected stock kit, new output, optional cases and layout files, WORLDGEN_VIEWER, WORLDGEN_KIT_ROOT and GEOMETRY_ASSET_TOOLING',
  );
const root = resolve(output);
const layout = await Bun.file(layoutPath ?? join(import.meta.dir, 'district.json')).json();
const scenes: { seed: number; world: string; light: string }[] = cases
  ? await Bun.file(cases).json()
  : [
      { seed: 71, world: 'green hills', light: 'daylight' },
      { seed: 92, world: 'canal', light: 'overcast' },
    ];
if (!Array.isArray(scenes) || !scenes.length) throw new Error('Expected at least one test case');
const run = async (command: string[]) => {
  const child = Bun.spawn(command, { stdout: 'inherit', stderr: 'inherit' });
  if ((await child.exited) !== 0) throw new Error('Review failed for ' + command.join(' '));
};
const tool = (name: string) => [process.execPath, join(GEOMETRY_ASSET_TOOLING, 'scripts', name + '.ts')];
await mkdir(root);
for (const [i, { seed, world, light }] of scenes.entries()) {
  const dir = join(root, String(i));
  await mkdir(dir);
  for (const [mode, cell] of [
    ['reference', 0],
    ['batched', layout.cell],
  ]) {
    const file = join(dir, mode + '.json');
    await writeFile(file, JSON.stringify({ ...layout, seed, cell }));
    const block = join(dir, mode);
    await run([...tool('stock-district'), resolve(kit), block, file]);
    await run([
      'heavy',
      '--gpu',
      WORLDGEN_VIEWER,
      '--route',
      block + '-flight',
      '--river',
      '--studio',
      block,
      '--focus',
      layout.focus,
      '--quality',
      'high',
      '--size',
      '1280x720',
      '--no-forest',
      '--grass',
      'off',
      '--seed',
      world,
      '--light',
      light,
      '--capture',
    ]);
  }
  await run([
    ...tool('stock-review'),
    join(dir, 'reference-flight'),
    join(dir, 'batched-flight'),
    join(dir, 'comparison'),
    '.03',
  ]);
}
