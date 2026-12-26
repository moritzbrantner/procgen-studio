// The page the editor's preview pane embeds (served at /studio/preview-viewer): the geometry viewer's stage with no
// run behind it. preview-browser.mjs draws what the pane posts to it.
const json = value => JSON.stringify(value).replaceAll('<', '\\u003c');
let page;

export function buildGeometryPreviewViewer() {
  page ??= (async () => {
    const result = await Bun.build({ entrypoints: [new URL('./preview-browser.mjs', import.meta.url).pathname], target: 'browser', minify: true });
    if (!result.success) throw new Error('Could not build the geometry preview: ' + result.logs.join('\n'));
    const code = (await result.outputs[0].text()).replaceAll('</script', '<\\/script');
    const licenses = json({
      'Three.js': await Bun.file(new URL('../LICENSE', import.meta.resolve('three'))).text(),
      'Procgen Studio': await Bun.file(new URL('../../LICENSE', import.meta.url)).text(),
    });
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Geometry preview</title><style>
*{box-sizing:border-box}html,body{margin:0;height:100%}body{font:14px system-ui,sans-serif;color:#202b27;background:#d9dfd9}.viewport{position:relative;height:100%}.viewport canvas{display:block;width:100%;height:100%;touch-action:none}.status{position:absolute;left:.6rem;top:.5rem;margin:0;padding:.3rem .5rem;background:#ffffffe8;border-radius:.3rem}.status:empty{display:none}.legend{position:absolute;left:.6rem;bottom:.5rem;margin:0;padding:.3rem .5rem;background:#ffffffe8;border-radius:.3rem;font-size:.75rem}canvas:focus-visible{outline:3px solid #c36b27;outline-offset:-3px}
</style></head><body><div id="viewport" class="viewport"><p id="status" class="status" role="status"></p><p class="legend">Grid: 1 metre · meshes shaded · curves as lines · points as dots</p></div>
<script id="software-licenses" type="application/json">${licenses}</script><script type="module">${code}</script></body></html>`;
  })();
  // A failed build is tried again by the next request.
  page.catch(() => { page = undefined; });
  return page;
}
