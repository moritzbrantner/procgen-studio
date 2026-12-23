// Node templates and settings for the Worldgen project. Pure: shared by the adapter, the browser editor and the tests.
// Each source node fills one part of the request that Worldgen's worldgen-studio command reads (docs/studio-producer.md
// in Worldgen), and World Plan runs the command. Worldgen checks the values, so its limits are not repeated here. To add
// a source, such as biome rules once the command reads them, add an entry to `sources`.

const tagged = kind => ({ kind: 'object', properties: { kind: { type: { kind: 'literal', value: kind } } } });
const port = (id, label) => ({ id, label, type: tagged('worldgen.' + id) });

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function only(data, keys, label) {
  if (!isRecord(data)) throw new Error(`${label} must be an object`);
  const unknown = Object.keys(data).find(key => !keys.includes(key));
  if (unknown) throw new Error(`${label} has no setting called ${unknown}`);
  return data;
}
function number(value, label) {
  if (!Number.isFinite(value)) throw new Error(`${label} must be a number`);
  return value;
}

/** The nodes that feed World Plan. `request` turns a node's settings into its fields of the request. */
export const sources = [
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
export const outputs = [
  { key: 'minimap', label: 'Minimap', path: 'minimap.png' },
  { key: 'heightfield', label: 'Heightfield', path: 'heightfield.png' },
  { key: 'routes', label: 'Routes', path: 'routes.json' },
];

const planDefaults = { centreX: 0, centreZ: 0, halfExtent: 800, metresPerPixel: 2 };
export const plan = {
  template: {
    id: 'worldgen.plan', kind: 'worldgen.plan', label: 'World Plan', category: 'Worldgen',
    data: planDefaults, inputs: sources.map(source => source.template.outputs[0]), outputs: outputs.map(({ key, label }) => port(key, label)),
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
    only(data, Object.keys(planDefaults), 'World Plan');
    const [centreX, centreZ, halfExtent, metresPerPixel] = Object.keys(planDefaults).map(key => number(data[key], `World Plan: ${key}`));
    return { area: { centre: [centreX, centreZ], halfExtent }, metresPerPixel };
  },
};

export const nodeTemplates = [...sources.map(source => source.template), plan.template];
export const nodeKinds = nodeTemplates.map(template => template.kind);
export const upgradeDocument = document => document;
