import { join } from 'node:path';
import { bundleViewer } from '../../src/author.ts';
import type { KitAsset, Resources } from './kit.ts';

/** An asset on the page, under its node's ID, with an earlier build of it when there is one. */
export type ViewerAsset = KitAsset & { id: string; baseline?: KitAsset };

export async function viewer(assets: ViewerAsset[], resources: Resources): Promise<string> {
  const code = await bundleViewer(join(import.meta.dir, 'viewer-browser.ts'), 'foliage viewer');
  const root = new URL('../', import.meta.resolve('three'));
  for (const [file, type] of [['basis_transcoder.js', 'text/javascript'], ['basis_transcoder.wasm', 'application/wasm']]) {
    const bytes = await Bun.file(new URL('examples/jsm/libs/basis/' + file, root)).arrayBuffer();
    resources['basis/' + file] = 'data:' + type + ';base64,' + Buffer.from(bytes).toString('base64');
  }
  const license = await Bun.file(new URL('LICENSE', root)).text();
  const data = JSON.stringify({ assets, resources, license, basis: 'Basis Universal, Binomial LLC, Apache 2.0 https://github.com/BinomialLLC/basis_universal' }).replaceAll('<', '\\u003c');
  return (await Bun.file(join(import.meta.dir, 'viewer.html')).text()) +
    `<script type="application/json" id="data">${data}</script><script type="module">${code}</script>`;
}
