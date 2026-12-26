// The same uncompressed texels go to Studio's GPU preview and the GLB encoder.
import { surfacePixels, finishLayers, stockAtlas } from 'stock-surface';
self.onmessage = ({ data: { names, options, overrides } }) => {
  const finished = finishLayers(options);
  const materials = names.map((name,i) => surfacePixels(name, options.weather ?? 0,
    overrides?.[i] ? finishLayers({ layers:{...finished,...overrides[i]} }) : finished));
  const atlas = stockAtlas();
  const arrays = materials.flatMap(m => [m.colour, m.normal, m.orm]).filter(Boolean);
  self.postMessage({ materials, atlas }, [...arrays,atlas.rgba].map(pixels => pixels.buffer));
};
