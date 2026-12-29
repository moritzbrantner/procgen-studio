// Asset Tooling's field-path family, loaded from the producer checkout. The tiles, their connection metadata, the
// composition operation and the reference evaluator are the producer's; this module only calls them.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkoutRevision } from '../../src/producers.ts';
import type { Connection, Edge } from './wfc.ts';

/** A file in Asset Tooling's asset store, with the metadata its maker gave it. */
type AssetRef = { sha256: string; metadata?: { generator?: string } };
type TileConnection = Connection & { appearance: string; dimensions: { pixels: [width: number, height: number] } };
type Registration = unknown;
type Stage = { id: string; registration: Registration; parameters: unknown; inputs: unknown };
type Build = { outputs: Record<string, AssetRef>; stages: { id: string; status: string; observations: unknown }[] };
export type Evaluation = { connections: number; mismatches: unknown[]; openEdges: unknown[] };
/** The parts of Asset Tooling's modules that this project calls, by file. */
type FieldPathModules = {
  'src/field-path-tiles.ts': {
    FIELD_PATH_FAMILY: string; FIELD_PATH_CODES: readonly string[];
    readFieldPathManifest(assets: string): Promise<unknown>;
    fieldPathStages(manifest: unknown, options: { variant: string }): Promise<Stage[]>;
    fieldPathRegistrations(): Promise<{ composition: Registration }>;
    readFieldPathConnection(ref: AssetRef): TileConnection;
    canConnectFieldPaths(a: AssetRef, b: AssetRef, edge: Edge): boolean;
    evaluateFieldPathLayout(rows: string[][]): Evaluation;
  };
  'src/component-builds.ts': {
    buildComponents(root: string, family: string, stages: Stage[], options: { signal?: AbortSignal }): Promise<Build>;
    stagesWith(build: Build, status: 'executed' | 'reused'): unknown[];
  };
  'src/asset-store.ts': { resolveAssetObject(root: string, ref: AssetRef): Promise<Uint8Array> };
  'src/image-rgba8.ts': { parseRgba8Image(bytes: Uint8Array): { width: number; height: number; pixels: Uint8Array } };
  'src/effect-flipbook-raster.ts': { encodeRgbaPng(width: number, height: number, pixels: Uint8Array): Uint8Array };
};
export type TileFamily = { variant: string; appearance: string; size: number; pieces: { id: string; ref: AssetRef }[]; executed: number; reused: number };
export type FieldPathProducer = Awaited<ReturnType<typeof loadProducer>>;

const compositionOperation = 'recipe.field-path.composition@1';
const load = <Path extends keyof FieldPathModules>(assets: string, path: Path): Promise<FieldPathModules[Path]> => import(pathToFileURL(join(assets, path)).href);

export async function loadProducer(assets: string) {
  const entry = join(assets, 'src/field-path-tiles.ts');
  if (!existsSync(entry)) {
    throw new Error(`Asset Tooling at ${assets} has no field-path family (src/field-path-tiles.ts). Pass --asset-tooling with a checkout of its main branch.`);
  }
  const [tiles, components, store, image, raster] = await Promise.all([
    load(assets, 'src/field-path-tiles.ts'), load(assets, 'src/component-builds.ts'), load(assets, 'src/asset-store.ts'),
    load(assets, 'src/image-rgba8.ts'), load(assets, 'src/effect-flipbook-raster.ts'),
  ]);
  const module = createHash('sha256').update(await readFile(entry)).digest('hex');
  const manifest = await tiles.readFieldPathManifest(assets);
  const tileStages = async (variant: string) => (await tiles.fieldPathStages(manifest, { variant })).filter(stage => stage.id.startsWith('tile.'));

  /** The sixteen textured tiles of one appearance, built (or reused) in the component store at `root`. */
  const output = (build: Build, id: string) => {
    const ref = build.outputs[id];
    if (!ref) throw new Error('Asset Tooling built no ' + id);
    return ref;
  };
  async function family(root: string, variant: string, signal?: AbortSignal): Promise<TileFamily> {
    const build = await components.buildComponents(root, tiles.FIELD_PATH_FAMILY, await tileStages(variant), signal ? { signal } : {});
    const pieces = tiles.FIELD_PATH_CODES.map(code => {
      const ref = output(build, 'tile.' + code);
      const connection = tiles.readFieldPathConnection(ref);
      if (connection.code !== code) throw new Error(`Asset Tooling's tile.${code} carries the connection of ${connection.id}`);
      return { id: connection.id, ref };
    });
    const [piece] = pieces;
    if (!piece) throw new Error('The field-path family has no pieces');
    const first = tiles.readFieldPathConnection(piece.ref);
    return { variant, appearance: first.appearance, size: first.dimensions.pixels[0], pieces,
      executed: components.stagesWith(build, 'executed').length, reused: components.stagesWith(build, 'reused').length };
  }

  /** The image of a grid of piece codes, composed by the producer's recipe.field-path.composition@1 from its tiles. */
  async function compose(root: string, variant: string, rows: string[][], signal?: AbortSignal) {
    const { composition } = await tiles.fieldPathRegistrations();
    const used = [...new Set(rows.flat())].sort().map(code => 'tile.' + code);
    const stages = [...await tileStages(variant),
      { id: 'layout', registration: composition, parameters: { rows }, inputs: { tiles: used } }];
    const build = await components.buildComponents(root, tiles.FIELD_PATH_FAMILY, stages, signal ? { signal } : {});
    const ref = output(build, 'layout');
    if (ref.metadata?.generator !== compositionOperation) throw new Error('The layout image was not made by ' + compositionOperation);
    const pixels = image.parseRgba8Image(await store.resolveAssetObject(root, ref));
    const stage = build.stages.find(item => item.id === 'layout');
    return { operation: compositionOperation, ref, status: stage?.status, observations: stage?.observations,
      width: pixels.width, height: pixels.height, png: raster.encodeRgbaPng(pixels.width, pixels.height, pixels.pixels) };
  }

  return {
    family, compose,
    readConnection: tiles.readFieldPathConnection,
    canConnect: tiles.canConnectFieldPaths,
    evaluate: tiles.evaluateFieldPathLayout,
    identity: { checkout: assets, ...checkoutRevision(assets), module: { path: 'src/field-path-tiles.ts', sha256: module } },
  };
}
