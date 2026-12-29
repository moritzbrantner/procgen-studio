// Modules that stock-workshop.ts resolves from the producers' checkouts when it bundles the Workshop page.
/** Whether the page being bundled holds plants, and so needs the wind. */
declare const HAS_HABITAT: boolean;
declare module 'stock-surface' {
  type Layers = Record<string, number>;
  type Pixels = Uint8Array<ArrayBuffer>;
  export type Surface = { edge: number; colour: Pixels; normal: Pixels; orm?: Pixels };
  export type Atlas = { tiles: string[]; rgba: Pixels; resolution: number };
  export function finishLayers(options: { weather?: number; layers?: Partial<Layers> }): Layers;
  export function stockAtlas(): Atlas;
  export function surfacePixels(name: string, weather: number, layers?: Layers): Surface;
}
declare module 'engine-wind' {
  type Plant = { sway: number; branch: number; flutter: number };
  export const windVertex: string;
  export function grassWind(height: number): Plant;
  export function treeWind(height: number): Plant;
  export function windFrameFields(wind: { direction: [number, number]; strength: number; gustStrength: number }): [number[], number[]];
  export function windMaterialFields(plant: Plant): number[];
}
declare module 'plant-bounds' {
  export function vegetationMotionMargin(wind: { sway: number; branch: number; flutter: number }, bounds: { maxStrength: number; maxGustStrength: number }): number;
}
