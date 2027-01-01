// Asset Tooling's Geometry Nodes operations (asset-tooling/operations/geometry-nodes), loaded from the producer
// checkout. The library, the pinned Blender, the interchange, the cache and the receipts are the producer's; this
// module only resolves the export and records which checkout ran.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkoutRevision } from '../../src/producers.ts';
import { isRecord, type Notify } from '../../src/project.ts';
import type { CheckedGroup, GeometryKind, GeometryOperations, GeometryRequest, PreviewModule, WarmOptions } from './contract.ts';

export const operation = 'asset-tooling/operations/geometry-nodes';

export type GeometryProducer = Awaited<ReturnType<typeof loadProducer>>;
export async function loadProducer(assets: string) {
  const manifest = join(assets, 'package.json');
  const declared: unknown = existsSync(manifest) ? JSON.parse(await readFile(manifest, 'utf8')).exports : undefined;
  const exports = isRecord(declared) ? declared : {};
  const entry = exports['./operations/geometry-nodes'];
  if (typeof entry !== 'string' || !existsSync(join(assets, entry))) {
    throw new Error(`Asset Tooling at ${assets} does not export ${operation}. Pass --asset-tooling with a checkout that includes moritzbrantner/asset-tooling#1109.`);
  }
  const module: GeometryOperations = await import(pathToFileURL(join(assets, entry)).href);
  for (const name of ['listGeometryNodeGroups', 'runGeometryNodeGroup', 'normalizeGeometryNodeValues', 'parseGeometrySidecar'] as const) {
    if (typeof module[name] !== 'function') throw new Error(`${operation} in ${assets} has no ${name}`);
  }
  // The preview session (asset-tooling#1454) is a module beside the operations: its export is not listed yet, because
  // an edit of the producer's package.json republishes every kit (asset-tooling#1453). A checkout from before it has none.
  const previewEntry = typeof exports['./operations/geometry-preview'] === 'string' ? exports['./operations/geometry-preview']
    : join(dirname(entry), 'geometry-preview.ts');
  const previews: PreviewModule | undefined = existsSync(join(assets, previewEntry)) ? await import(pathToFileURL(join(assets, previewEntry)).href) : undefined;
  const { openGeometryPreview } = previews ?? {}, { geometryKindAccepts } = module;
  return {
    /**
     * Opens the producer's preview session: Blenders that keep a family's node trees built, so a changed value is
     * answered from them. Its `run` takes `run`'s request and writes the same files, with no receipt and no cache
     * entry. Undefined when the checkout has no preview.
     */
    preview: typeof openGeometryPreview === 'function' ? (options: { cacheDirectory: string }) => openGeometryPreview(options) : undefined,
    /**
     * What the library is made of right now, read from the checkout: the runner's and the interchange's digests and
     * each family's. A preview kept for one of them is not shown for another.
     */
    sources: async () => {
      const { runner, interchange, digests } = await module.geometryNodesSources();
      return { runner: runner.sha256, interchange: interchange.sha256, families: digests.families };
    },
    list: (options: { cacheDirectory: string }) => (module.listGeometryOperations ?? module.listGeometryNodeGroups)(options),
    run: (request: GeometryRequest, options: Parameters<GeometryOperations['runGeometryNodeGroup']>[1]) => module.runGeometryNodeGroup(request, options),
    /**
     * Runs `body`'s steps on one Blender that ends with it (asset-tooling#1247), with the bytes and cache keys of separate
     * runs. `options.steps` receives how each one ran. A checkout from before it starts Blender for every step.
     */
    warm: module.withWarmGeometryNodes ?? (<Result>(body: () => Promise<Result>, _options: WarmOptions) => body()),
    /** The meshes that live on whole in a later step, such as a tree's leaves once it is joined: no pieces of their own. */
    carried: (nodes: Parameters<NonNullable<GeometryOperations['carriedMeshes']>>[0]) => module.carriedMeshes?.(nodes) ?? new Set<string>(),
    /** The producer's own check of a request against a group's interface (values, limits, unsupported sockets). */
    check: (group: CheckedGroup, request: GeometryRequest) => module.normalizeGeometryNodeValues(group, request),
    parseSidecar: (value: unknown) => module.parseGeometrySidecar(value),
    /**
     * The producer's rule for which output kind an input kind accepts (asset-tooling#1106). A checkout from before
     * kinds has none, and its listing declares no kinds, so Studio's copy of the rule only sees starter kinds there.
     */
    accepts: typeof geometryKindAccepts === 'function' ? (input: GeometryKind, output: GeometryKind) => geometryKindAccepts(input, output) : undefined,
    identity: { checkout: assets, ...checkoutRevision(assets), operation, entry },
  };
}

// Isolate the recipe cache environment across concurrent variations.
type KitOptions = { assets: string; run: string; cache: string; notify: Notify; signal?: AbortSignal | undefined; collision: boolean };
export async function buildKit({ assets, run, cache, signal, notify, collision }: KitOptions) {
  const kit = join(run, 'lods');
  await execute('studio-lods.ts', [run, kit]);
  if (collision) {
    notify('Compile collision from the selected kit variants in Asset Tooling');
    await execute('kit-collision.ts', [join(run, 'collision.recipe.json'), '-', kit, join(run, 'collision.json')]);
  }

  async function execute(name: string, args: string[]) {
    const script = join(assets, 'scripts', name);
    if (!existsSync(script)) throw new Error('Missing Asset Tooling script ' + name);
    signal?.throwIfAborted();
    const child = Bun.spawn([process.execPath, script, ...args], {
      cwd: assets, env: { ...process.env, ASSET_TOOLING_GENERATION_CACHE_DIR: cache },
      stdout: 'ignore', stderr: 'pipe', ...(signal ? { signal } : {}),
    });
    const [status, messages] = await Promise.all([child.exited, new Response(child.stderr).text()]);
    signal?.throwIfAborted();
    if (status !== 0) throw new Error('Asset Tooling ' + name + ' failed. ' + messages.trim());
    if (messages.trim()) notify(messages.trim());
  }
}
