// Asset Tooling's stock materials as swatches for the finish menu. The palette is a literal in its Blender code
// (`FINISHES` in stock.py), which is read here as text: the producer's Python is never run.
import type { Finish } from './catalog.ts';

const number = String.raw`\s*(\d*\.?\d+)\s*`;
const colours = new RegExp(String.raw`"([^"]+)"\s*:\s*\(${number},${number},${number}\)`, 'g');

/** A linear channel as two sRGB hex digits. */
function channel(text: string) {
  const linear = Number(text), value = linear <= .0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - .055;
  return Math.round(Math.min(1, Math.max(0, value)) * 255).toString(16).padStart(2, '0');
}

/**
 * The palette in its own order, which gives each material its number. Empty when the source has none, or has an entry
 * that cannot be read: leaving that one out would give every later material the wrong number.
 */
export function readFinishes(source: string): Finish[] {
  const literal = /^FINISHES = \{([^}]*)\}/m.exec(source)?.[1];
  if (literal === undefined) return [];
  const finishes = Array.from(literal.matchAll(colours), ([, name = '', red = '', green = '', blue = '']) =>
    ({ name, colour: '#' + [red, green, blue].map(channel).join('') }));
  return finishes.length === literal.split(':').length - 1 ? finishes : [];
}
