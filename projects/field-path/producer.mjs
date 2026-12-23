// Asset Tooling's field-path family, loaded from the producer checkout. The tiles, their connection metadata, the
// composition operation and the reference evaluator are the producer's; this module only calls them.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkoutRevision } from '../../src/producers.mjs';

const compositionOperation = 'recipe.field-path.composition@1';
const load = (assets, path) => import(pathToFileURL(join(assets, path)).href);

export async function loadProducer(assets) {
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
  const tileStages = async variant => (await tiles.fieldPathStages(manifest, { variant })).filter(stage => stage.id.startsWith('tile.'));

  /** The sixteen textured tiles of one appearance, built (or reused) in the component store at `root`. */
  async function family(root, variant, signal) {
    const build = await components.buildComponents(root, tiles.FIELD_PATH_FAMILY, await tileStages(variant), signal ? { signal } : {});
    const pieces = tiles.FIELD_PATH_CODES.map(code => {
      const ref = build.outputs['tile.' + code];
      const connection = tiles.readFieldPathConnection(ref);
      if (connection.code !== code) throw new Error(`Asset Tooling's tile.${code} carries the connection of ${connection.id}`);
      return { id: connection.id, ref };
    });
    const first = tiles.readFieldPathConnection(pieces[0].ref);
    return { variant, appearance: first.appearance, size: first.dimensions.pixels[0], pieces,
      executed: components.stagesWith(build, 'executed').length, reused: components.stagesWith(build, 'reused').length };
  }

  /** The image of a grid of piece codes, composed by the producer's recipe.field-path.composition@1 from its tiles. */
  async function compose(root, variant, rows, signal) {
    const { composition } = await tiles.fieldPathRegistrations();
    const used = [...new Set(rows.flat())].sort().map(code => 'tile.' + code);
    const stages = [...await tileStages(variant),
      { id: 'layout', registration: composition, parameters: { rows }, inputs: { tiles: used } }];
    const build = await components.buildComponents(root, tiles.FIELD_PATH_FAMILY, stages, signal ? { signal } : {});
    const ref = build.outputs.layout;
    if (ref.metadata?.generator !== compositionOperation) throw new Error('The layout image was not made by ' + compositionOperation);
    const pixels = image.parseRgba8Image(await store.resolveAssetObject(root, ref));
    const stage = build.stages.find(item => item.id === 'layout');
    return { operation: compositionOperation, ref, status: stage.status, observations: stage.observations,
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
