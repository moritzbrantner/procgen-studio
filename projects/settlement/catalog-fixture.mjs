export const fixtureCatalog = {
  schema: 'settlement-prop-catalog-v1',
  assets: ['vegetable-bed', 'crate', 'bench', 'bed', 'table', 'chair', 'barrel', 'stall', 'lantern-post', 'footbridge', 'fence'].map(id => ({
    id, key: 'settlement.props.' + id, label: id, family: 'fixture', triangleBudget: 40,
    parameterSchema: { type: 'object', additionalProperties: false, properties: id === 'vegetable-bed' ? {
      cropSeed: { type: 'integer', minimum: 1, maximum: 1999, default: 1147 },
    } : {} },
  })),
};
