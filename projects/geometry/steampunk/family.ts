// Versioned authoring settings shared by stock assemblies. All distances in metres.
import { createHash } from 'node:crypto';
import { isRecord } from '../../../src/project.ts';
import type { SurfaceOptions } from '../workshop.ts';

/** What a family profile can set for every house, and per house what differs. */
export type FamilyOptions = SurfaceOptions & {
  width?: number; depth?: number; floors?: number; seed?: number; detail?: number; triangles?: number; interior?: boolean; cellar?: boolean;
  wing?: 'loft' | 'rooms'; condition?: 'occupied' | 'abandoned'; style?: 'workshop' | 'observatory' | 'merchant';
  palette?: 'brick' | 'plaster' | 'soot'; window?: 'smoked' | 'lit' | 'mixed';
};
export type FamilySpec = { version?: number; defaults?: FamilyOptions; overrides?: Record<string, FamilyOptions> };

const ranges: Record<string, { low: number; high: number; whole?: boolean }> = {
  width: { low: 4, high: 6 }, depth: { low: 4, high: 6 }, floors: { low: 2, high: 5, whole: true }, seed: { low: 0, high: 2147483647, whole: true },
  weather: { low: 0, high: 1 }, detail: { low: 0, high: 1 }, triangles: { low: 12, high: 50000, whole: true },
};
const choices: Record<string, readonly unknown[]> = {
  interior: [true, false], cellar: [true, false], wing: ['loft', 'rooms'], condition: ['occupied', 'abandoned'],
  style: ['workshop', 'observatory', 'merchant'], palette: ['brick', 'plaster', 'soot'], window: ['smoked', 'lit', 'mixed'],
};
const layers = ['rain', 'soot', 'wear', 'oxidation', 'scratches', 'trim', 'warning'];
const within = (value: unknown, low: number, high: number) => typeof value === 'number' && value >= low && value <= high;

function checkOptions(row: unknown) {
  if (!isRecord(row)) throw new Error('Expected family settings');
  for (const [key, value] of Object.entries(row)) {
    const range = Object.hasOwn(ranges, key) ? ranges[key] : undefined;
    if (range) {
      if (!within(value, range.low, range.high) || (range.whole && !Number.isInteger(value))) throw new Error(`Invalid ${key}`);
    } else if (key === 'layers' && isRecord(value)) {
      for (const [layer, strength] of Object.entries(value)) {
        if (!layers.includes(layer) || !within(strength, 0, 1)) throw new Error(`Invalid finish layer ${layer}`);
      }
    } else if (!Object.hasOwn(choices, key) || !choices[key]?.includes(value)) {
      throw new Error('Unknown setting or value: ' + key);
    }
  }
}

/** The settings of one house, or of `sash` for the loose windows: the defaults with its own on top. */
export function familyOptions(spec: FamilySpec, key: string): FamilyOptions {
  const own = spec.overrides?.[key];
  const options = { ...spec.defaults, ...own };
  if (options.layers) options.layers = { ...spec.defaults?.layers, ...own?.layers };
  return options;
}

/** Refuses a profile with an unknown setting, a value out of range or a cellar without a wing to enter it from. */
export function checkFamily(value: unknown): FamilySpec {
  if (!isRecord(value) || value.version !== 1 || Object.keys(value).some(key => !['version', 'defaults', 'overrides'].includes(key))) {
    throw new Error('Expected family version 1 with defaults and overrides');
  }
  const { defaults = {}, overrides = {} } = value;
  if (!isRecord(overrides)) throw new Error('Expected family overrides');
  for (const row of [defaults, ...Object.values(overrides)]) checkOptions(row);
  const spec: FamilySpec = value;
  for (const key of ['townhouse', 'emporium', 'beacon']) {
    const options = familyOptions(spec, key);
    if (options.cellar && (!options.wing || options.interior === false)) throw new Error('A cellar needs an enterable wing');
  }
  return spec;
}

/** Refuses a profile that would change the layout of assemblies that already have their geometry. */
export function checkSurfaceFamily(value: unknown): FamilySpec {
  const spec = checkFamily(value);
  for (const row of [spec.defaults ?? {}, ...Object.values(spec.overrides ?? {})]) {
    if (Object.keys(row).some(key => !['weather', 'layers', 'triangles'].includes(key))) {
      throw new Error('Linked assemblies already contain their geometry. Apply layout settings before linking.');
    }
  }
  return spec;
}

/** Whether a house's window number `index` is lit. The same seed always lights the same windows. */
export function isLit(options: FamilyOptions, otherwise: boolean, index: number): boolean {
  if (options.window === 'lit' || options.window === 'smoked') return options.window === 'lit';
  if (options.seed === undefined) return otherwise;
  return (createHash('sha256').update(`${options.seed}/${index}`).digest()[0] ?? 0) < 128;
}
