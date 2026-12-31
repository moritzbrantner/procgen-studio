// Builds what a page needs to run Worldgen graphs itself: the worker and Worldgen's WebAssembly, side by side in a directory.
import { cp, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { bundleWorker } from '../../src/author.ts';

/** `checkouts` are built ones, but for Worldgen's WebAssembly, which wasm-pack builds here. Returns the worker's file name. */
export async function buildPageWorker(checkouts: Record<'workflow-editor' | 'workflow-runner' | 'worldgen', string>, directory: string): Promise<string> {
  const { worldgen } = checkouts, name = 'worldgen_plan_wasm', pkg = join(worldgen, 'target', name);
  const child = Bun.spawn(['wasm-pack', 'build', 'crates/worldgen-plan-wasm', '--release', '--target', 'web', '--out-dir', pkg, '--out-name', name],
    { cwd: worldgen, stdout: 'inherit', stderr: 'inherit' });
  if (await child.exited !== 0) throw new Error('wasm-pack could not build Worldgen in ' + worldgen);
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'worker.js'), await bundleWorker(join(import.meta.dir, 'page-worker.ts'),
    { editor: checkouts['workflow-editor'], runner: checkouts['workflow-runner'], modules: { 'worldgen-plan-wasm': join(pkg, name + '.js') } }));
  await cp(join(pkg, name + '_bg.wasm'), join(directory, name + '_bg.wasm'));
  return 'worker.js';
}
