import { join } from 'node:path';

export async function viewer(assets, resources) {
  const bundle = await Bun.build({ entrypoints: [join(import.meta.dir, 'viewer-browser.mjs')], target: 'browser', minify: true });
  if (!bundle.success) throw new Error(bundle.logs.join('\n'));
  const root = new URL('../', import.meta.resolve('three'));
  for (const [file, type] of [['basis_transcoder.js', 'text/javascript'], ['basis_transcoder.wasm', 'application/wasm']]) {
    const bytes = await Bun.file(new URL('examples/jsm/libs/basis/' + file, root)).arrayBuffer();
    resources['basis/' + file] = 'data:' + type + ';base64,' + Buffer.from(bytes).toString('base64');
  }
  const license = await Bun.file(new URL('LICENSE', root)).text();
  const code = (await bundle.outputs[0].text()).replaceAll('</script', '<\\/script');
  const data = JSON.stringify({ assets, resources, license, basis: 'Basis Universal, Binomial LLC, Apache 2.0 https://github.com/BinomialLLC/basis_universal' }).replaceAll('<', '\\u003c');
  return (await Bun.file(join(import.meta.dir, 'viewer.html')).text()) +
    `<script type="application/json" id="data">${data}</script><script type="module">${code}</script>`;
}
