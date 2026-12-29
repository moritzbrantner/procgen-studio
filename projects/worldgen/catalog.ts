// Node templates and settings for the Worldgen project. Pure: shared by the adapter, the browser editor and the tests.
// Each source node fills one part of the request that Worldgen's worldgen-studio command reads (docs/studio-producer.md
// in Worldgen), and World Plan runs the command. Worldgen checks the values; a `min` or `max` here only guides the form. To
// add a source, add an entry to `sources`.

import type { WorkflowEditorPortType } from '@moritzbrantner/workflow-editor/core';
import { isRecord, type ProjectTemplate, type WorkflowDocument, type WorkflowPort } from '../../src/project.ts';

type Data = Record<string, unknown>;
/** A node, and how its settings become fields of the request. */
export type Entry = { template: ProjectTemplate; request(data: unknown): Data };
export type OutputKey = 'minimap' | 'heightfield' | 'routes';

const tagged = (kind: string): WorkflowEditorPortType => ({ kind: 'object', properties: { kind: { type: { kind: 'literal', value: kind } } } });
const port = (id: string, label: string): WorkflowPort => ({ id, label, type: tagged('worldgen.' + id) });

function only(data: unknown, keys: readonly string[], label: string): Data {
  if (!isRecord(data)) throw new Error(`${label} must be an object`);
  const unknown = Object.keys(data).find(key => !keys.includes(key));
  if (unknown) throw new Error(`${label} has no setting called ${unknown}`);
  return data;
}
function number(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${label} must be a number`);
  return value;
}

/** Worldgen's default biome rules: what `worldgen-studio --print-default-biomes` prints. The integration test compares them. */
const biomeDefaults: Record<string, Record<string, number>> = {
  tundra: { maxTemperature: -0.28 },
  alpine: { minContinentalness: 0.22, minRuggedness: -0.05 },
  drylands: { maxMoisture: -0.2 },
  forest: { minMoisture: 0.12 },
};
const biomeField = (path: `${string}.${string}`, label: string, description: string): NonNullable<ProjectTemplate['inspectorFields']>[number] => {
  const [biome = '', key = ''] = path.split('.');
  const defaultValue = biomeDefaults[biome]?.[key];
  if (defaultValue === undefined) throw new Error('No biome rule is called ' + path);
  return { path, label, kind: 'number', defaultValue, required: true, min: -1, max: 1, step: 0.01, slider: true, description };
};

/** The nodes that feed World Plan. `request` turns a node's settings into its fields of the request. */
export const sources: readonly Entry[] = [
  {
    template: {
      id: 'worldgen.seed', kind: 'worldgen.seed', label: 'Seed', category: 'Worldgen',
      data: { seed: 'green hills' }, inputs: [], outputs: [port('seed', 'Seed')],
      inspectorFields: [{ path: 'seed', label: 'World seed', kind: 'text', defaultValue: 'green hills', required: true,
        description: 'The seed as typed on the Worldgen page. The same text gives the same world.' }],
    },
    request(data) {
      const { seed } = only(data, ['seed'], 'Seed');
      if (typeof seed !== 'string' || !seed.trim()) throw new Error('Seed: give the world seed as text');
      return { seed };
    },
  },
  {
    template: {
      id: 'worldgen.biomes', kind: 'worldgen.biomes', label: 'Biome', category: 'Worldgen',
      data: biomeDefaults, inputs: [], outputs: [port('biomes', 'Biomes')],
      inspectorFields: [
        { ...biomeField('tundra.maxTemperature', 'Tundra: warmest', 'The highest temperature that is still tundra. Higher gives more. Tundra goes before every other biome.'),
          inlinePort: { direction: 'output', id: 'biomes' } },
        biomeField('alpine.minContinentalness', 'Mountains: least continentalness', 'Lower gives more mountains, where the ground is also rugged enough.'),
        biomeField('alpine.minRuggedness', 'Mountains: least ruggedness', 'Lower gives more mountains, where the ground is also far enough inland.'),
        biomeField('drylands.maxMoisture', 'Drylands: highest moisture', 'Higher gives more drylands.'),
        biomeField('forest.minMoisture', 'Forest: least moisture', 'Lower gives more forest. At least the drylands\' highest moisture; what lies between the two is plains.'),
      ],
    },
    request(data) {
      const biomes = only(data, Object.keys(biomeDefaults), 'Biome');
      for (const [biome, defaults] of Object.entries(biomeDefaults)) {
        const rules = only(biomes[biome], Object.keys(defaults), `Biome: ${biome}`);
        for (const key of Object.keys(defaults)) number(rules[key], `Biome: ${biome}.${key}`);
      }
      return { biomes };
    },
  },
  {
    template: {
      id: 'worldgen.settlements', kind: 'worldgen.settlements', label: 'Settlement Rules', category: 'Worldgen',
      data: { density: 1, rules: {} }, inputs: [], outputs: [port('settlements', 'Settlements')],
      inspectorFields: [
        { path: 'density', inlinePort: { direction: 'output', id: 'settlements' }, label: 'Density', kind: 'number', defaultValue: 1, required: true, min: 0,
          description: 'How many settlements the land carries. 0 is none, 1 is the default.' },
        { path: 'rules', label: 'Changed rules', kind: 'json', defaultValue: {}, required: true,
          description: 'What differs from the default rules, for example {"roads": {"path": {"maxGrade": 0.12}}}. A list replaces the whole list. worldgen-studio --print-default-rules prints the defaults.' },
      ],
    },
    request(data) {
      const { density, rules } = only(data, ['density', 'rules'], 'Settlement Rules');
      if (!isRecord(rules)) throw new Error('Settlement Rules: the changed rules must be a JSON object');
      return { settlements: { density: number(density, 'Settlement Rules: density'), rules } };
    },
  },
];

/** World Plan's outputs: the command's files by their key in its manifest. */
export const outputs: readonly { key: OutputKey; label: string; path: string }[] = [
  { key: 'minimap', label: 'Minimap', path: 'minimap.png' },
  { key: 'heightfield', label: 'Heightfield', path: 'heightfield.png' },
  { key: 'routes', label: 'Routes', path: 'routes.json' },
];

const planDefaults = { centreX: 0, centreZ: 0, halfExtent: 800, metresPerPixel: 2 };
export const plan: Entry = {
  template: {
    id: 'worldgen.plan', kind: 'worldgen.plan', label: 'World Plan', category: 'Worldgen',
    data: planDefaults, inputs: sources.flatMap(source => source.template.outputs), outputs: outputs.map(({ key, label }) => port(key, label)),
    inspectorFields: [
      { path: 'centreX', label: 'Centre x (m)', kind: 'number', defaultValue: 0, required: true, section: 'Area', description: 'East is positive.' },
      { path: 'centreZ', label: 'Centre z (m)', kind: 'number', defaultValue: 0, required: true, section: 'Area', description: 'South is positive.' },
      { path: 'halfExtent', label: 'Half extent (m)', kind: 'number', defaultValue: 800, required: true, section: 'Area',
        description: 'From the centre to each side. The map grows to whole 64 m chunks. A larger area takes longer.' },
      { path: 'metresPerPixel', label: 'Metres per pixel', kind: 'number', defaultValue: 2, required: true, section: 'Area',
        description: 'Must divide a 64 m chunk into whole pixels: 0.5, 1, 2, 4 and so on.' },
    ],
  },
  request(data) {
    const settings = only(data, Object.keys(planDefaults), 'World Plan');
    const read = (key: keyof typeof planDefaults) => number(settings[key], `World Plan: ${key}`);
    const centreX = read('centreX'), centreZ = read('centreZ'), halfExtent = read('halfExtent'), metresPerPixel = read('metresPerPixel');
    return { area: { centre: [centreX, centreZ], halfExtent }, metresPerPixel };
  },
};

export const nodeTemplates = [...sources.map(source => source.template), plan.template];
export const nodeKinds = nodeTemplates.map(template => template.kind);
export const upgradeDocument = (document: WorkflowDocument) => document;
