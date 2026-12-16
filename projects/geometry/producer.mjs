// Asset Tooling's Geometry Nodes operations (asset-tooling/operations/geometry-nodes), loaded from the producer
// checkout. The library, the pinned Blender, the interchange, the cache and the receipts are the producer's; this
// module only resolves the export and records which checkout ran.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkoutRevision } from '../field-path/wfc.mjs';

export const operation = 'asset-tooling/operations/geometry-nodes';

export async function loadProducer(assets) {
  const manifest = join(assets, 'package.json');
  const exports = existsSync(manifest) ? JSON.parse(await readFile(manifest, 'utf8')).exports ?? {} : {};
  const entry = exports['./operations/geometry-nodes'];
  if (typeof entry !== 'string' || !existsSync(join(assets, entry))) {
    throw new Error(`Asset Tooling at ${assets} does not export ${operation}. Pass --asset-tooling with a checkout that includes moritzbrantner/asset-tooling#1109.`);
  }
  const module = await import(pathToFileURL(join(assets, entry)).href);
  for (const name of ['listGeometryNodeGroups', 'runGeometryNodeGroup', 'normalizeGeometryNodeValues', 'parseGeometrySidecar']) {
    if (typeof module[name] !== 'function') throw new Error(`${operation} in ${assets} has no ${name}`);
  }
  return {
    list: options => (module.listGeometryOperations ?? module.listGeometryNodeGroups)(options),
    run: (request, options) => module.runGeometryNodeGroup(request, options),
    /** The producer's own check of a request against a group's interface (values, limits, unsupported sockets). */
    check: (group, request) => module.normalizeGeometryNodeValues(group, request),
    parseSidecar: value => module.parseGeometrySidecar(value),
    /**
     * The producer's rule for which output kind an input kind accepts (asset-tooling#1106). A checkout from before
     * kinds has none, and its listing declares no kinds, so Studio's copy of the rule only sees starter kinds there.
     */
    accepts: typeof module.geometryKindAccepts === 'function' ? (input, output) => module.geometryKindAccepts(input, output) : undefined,
    identity: { checkout: assets, ...checkoutRevision(assets), operation, entry },
  };
}

// Isolate the recipe cache environment across concurrent variations.
export async function buildLods({ assets, run, cache, signal, notify }) {
  const script = join(assets, 'scripts/studio-lods.ts');
  if (!existsSync(script)) throw new Error('--lods needs Asset Tooling with scripts/studio-lods.ts');
  signal?.throwIfAborted();
  const child = Bun.spawn([process.execPath, script, run, join(run, 'lods')], {
    cwd: assets, env: { ...process.env, ASSET_TOOLING_GENERATION_CACHE_DIR: cache },
    stdout: 'ignore', stderr: 'pipe', signal,
  });
  const [status, messages] = await Promise.all([child.exited, new Response(child.stderr).text()]);
  signal?.throwIfAborted();
  if (status !== 0) throw new Error('Asset Tooling could not build LODs. ' + messages.trim());
  notify(messages.trim());
}
