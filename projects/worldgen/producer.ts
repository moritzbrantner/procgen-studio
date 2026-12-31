// Runs Worldgen's worldgen-studio command from its checkout. Generation is Worldgen's: this module reads its files and makes
// none of their content.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { checkPlan, type Manifest, type World, type WorldRequest } from './world.ts';

const crate = 'worldgen-studio';

/** Run the command for the request at `requestPath` into `directory` and return its manifest. */
export async function runWorldgen(checkout: string, requestPath: string, directory: string, signal?: AbortSignal): Promise<Manifest> {
  if (!existsSync(join(checkout, 'apps', crate, 'Cargo.toml'))) {
    throw new Error(`Worldgen at ${checkout} has no ${crate} command. Pass --worldgen with a checkout of its main branch.`);
  }
  // cargo run rebuilds only after an edit, so a checkout passed with --worldgen never runs a stale binary.
  const child = Bun.spawn(['cargo', 'run', '--release', '--quiet', '-p', crate, '--', requestPath, directory],
    { cwd: checkout, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', ...(signal ? { signal } : {}) });
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  signal?.throwIfAborted();
  if (code !== 0) throw new Error(stderr.trim().replaceAll(requestPath + ': ', '') || `${crate} exited with code ${code}`);
  return JSON.parse(stdout);
}

/** The world whose files lie in `directory`, checked. */
export const readPlan = (directory: string, request: WorldRequest, manifest: Manifest): Promise<World> =>
  checkPlan(path => readFile(join(directory, path)), request, manifest);
