// Rebuild any subset of the local verified catalog without modifying the original bundles.
import { join, resolve } from 'node:path';
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises';

const [, , source, target, ...names] = process.argv;
const blender = process.env.ASSET_TOOLING_BLENDER;
if (!source || !target || !blender) throw new Error('Expected ASSET_TOOLING_BLENDER, verified catalog, output and optional release names');
type Bundle = { release: string; assets: { path: string }[] };
const library: { version: number; rejected: unknown[]; bundles: Bundle[] } = await Bun.file(join(source, 'library.json')).json();
if (library.version !== 1 || library.rejected.length) throw new Error('Resolve rejected releases before building');
const available = library.bundles.filter((b) => b.assets.some((a) => /\.gl(tf|b)$/.test(a.path)));
const requested = new Set(names.length ? names : available.map((b) => b.release));
for (const id of requested) {
  if (!/^[a-z0-9_-]+$/.test(id) || !available.some((b) => b.release === id)) throw new Error('Unknown scene release ' + id);
}
await mkdir(target, { recursive: true });
for (const id of requested) {
  const output = resolve(target, id + '.blend');
  if (await Bun.file(output).exists()) throw new Error('Already exists ' + output);
  const stage = await mkdtemp(join(resolve(target), '.building-'));
  try {
    const file = join(stage, id + '.blend');
    const child = Bun.spawn([
      'heavy', '--gpu', blender, '-b', '-t', '6', '--factory-startup', '--disable-autoexec',
      '--python-exit-code', '1', '-P', join(import.meta.dir, 'release-library.py'), '--', resolve(source), id, file,
    ], { stdout: 'inherit', stderr: 'inherit' });
    if (await child.exited) throw new Error('Blender import failed for ' + id);
    await rename(file, output);
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
