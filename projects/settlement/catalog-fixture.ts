const furniture = {
  seed: { type: 'integer', minimum: 0, maximum: 4294967295, default: 10, title: 'Furniture seed' },
  length: { type: 'number', minimum: 0.3, maximum: 4, default: 1.5, title: 'Length' },
  width: { type: 'number', minimum: 0.2, maximum: 2, default: 0.5, title: 'Width' },
  height: { type: 'number', minimum: 0.2, maximum: 2, default: 0.8, title: 'Height' },
  plankCount: { type: 'integer', minimum: 2, maximum: 12, default: 3, title: 'Plank count' },
  plankThickness: { type: 'number', minimum: 0.01, maximum: 0.08, default: 0.04, title: 'Plank thickness' },
  beamThickness: { type: 'number', minimum: 0.03, maximum: 0.16, default: 0.09, title: 'Beam thickness' },
  taper: { type: 'number', minimum: 0, maximum: 0.8, default: 0.15, title: 'Taper' },
  splay: { type: 'number', minimum: 0, maximum: 0.3, default: 0.05, title: 'Splay' },
  runner: { type: 'boolean', default: false, title: 'Runner' },
};
const parameterSchema = (properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, properties });

export const fixtureCatalog = {
  schema: 'settlement-prop-catalog-v1',
  assets: ['vegetable-bed', 'crate', 'bench', 'stool', 'bed', 'table', 'chair', 'barrel', 'stall', 'lantern-post', 'footbridge', 'fence'].map(id => ({
    id, key: 'settlement.props.' + id, label: id, family: 'fixture', triangleBudget: 40,
    parameterSchema: id === 'vegetable-bed' ? parameterSchema({
      cropSeed: { type: 'integer', minimum: 1, maximum: 1999, default: 1147 },
    }) : ['table', 'bench', 'stool'].includes(id) ? { ...parameterSchema({ ...furniture }), 'x-opt-in': true } : parameterSchema({}),
  })),
};
