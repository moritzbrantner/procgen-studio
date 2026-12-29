// The same uncompressed texels go to Studio's GPU preview and the GLB encoder.
import { surfacePixels, finishLayers, stockAtlas, type Atlas, type Surface } from 'stock-surface';
import type { SurfaceLayers, SurfaceOptions } from './workshop.ts';

/** What the page asks for: a material per name, with the layers a workflow node set for it. */
export type PaintRequest = { names: string[]; options: SurfaceOptions; overrides: (SurfaceLayers | undefined)[] };
export type Painted = { materials: Surface[]; atlas: Atlas };

self.onmessage = ({ data: { names, options, overrides } }: MessageEvent<PaintRequest>) => {
  const finished = finishLayers(options);
  const materials = names.map((name,i) => surfacePixels(name, options.weather ?? 0,
    overrides[i] ? finishLayers({ layers:{...finished,...overrides[i]} }) : finished));
  const atlas = stockAtlas();
  const arrays = materials.flatMap(m => [m.colour, m.normal, ...(m.orm ? [m.orm] : [])]);
  const painted: Painted = { materials, atlas };
  self.postMessage(painted, { transfer: [...arrays,atlas.rgba].map(pixels => pixels.buffer) });
};
