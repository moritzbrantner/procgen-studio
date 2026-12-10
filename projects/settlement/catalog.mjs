const assetType = { kind: 'object', properties: { kind: { type: { kind: 'literal', value: 'settlement.asset' } } } };
const output = { id: 'asset', label: 'Generated prop', type: assetType };
export const showcase = {
  id: 'settlement.showcase', kind: 'settlement.showcase', label: 'Inspect generated props', category: 'Review', data: {},
  inputs: [{ id: 'assets', label: 'Generated props', type: { kind: 'array', element: assetType }, cardinality: { min: 1 } }],
  outputs: [],
};

export const isObject = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const assetId = /^[a-z]+(?:-[a-z]+)*$/;

export function createSettlementCatalog(value) {
  if (!isObject(value) || value.schema !== 'settlement-prop-catalog-v1' || !Array.isArray(value.assets) || !value.assets.length) {
    throw new Error('Unsupported settlement prop catalog schema');
  }
  const entries = new Map();
  const templates = new Map([[showcase.kind, showcase]]);
  for (const asset of value.assets) {
    if (!isObject(asset) || typeof asset.id !== 'string' || !assetId.test(asset.id) ||
        asset.key !== 'settlement.props.' + asset.id || entries.has(asset.key) ||
        typeof asset.label !== 'string' || !asset.label || typeof asset.family !== 'string' || !asset.family ||
        !Number.isSafeInteger(asset.triangleBudget) || asset.triangleBudget < 1) {
      throw new Error('Invalid settlement prop catalog entry');
    }
    const schema = asset.parameterSchema;
    if (!isObject(schema) || schema.type !== 'object' || schema.additionalProperties !== false || !isObject(schema.properties)) {
      throw new Error('Invalid parameter schema for ' + asset.key);
    }
    const inspectorFields = [];
    const data = {};
    for (const [name, field] of Object.entries(schema.properties)) {
      // The selected-prop CLI currently accepts only this integer setting. Refuse unexplained controls.
      if (name !== 'cropSeed' || !isObject(field) || field.type !== 'integer' ||
          !Number.isSafeInteger(field.minimum) || !Number.isSafeInteger(field.maximum) ||
          !Number.isSafeInteger(field.default) || field.default < field.minimum || field.default > field.maximum) {
        throw new Error('Unsupported parameter schema for ' + asset.key + '.' + name);
      }
      data[name] = field.default;
      inspectorFields.push({ path: name, label: field.title ?? 'Crop seed', kind: 'number', defaultValue: field.default,
        min: field.minimum, max: field.maximum, required: true,
        ...(typeof field.description === 'string' ? { description: field.description } : {}) });
    }
    entries.set(asset.key, asset);
    templates.set(asset.key, { id: asset.key, kind: asset.key, label: asset.label, category: asset.family,
      data, inputs: [], outputs: [output], inspectorFields });
  }
  return { entries, templates };
}

export function settlementSettings(entry, data) {
  if (!isObject(data)) throw new Error('Settlement prop settings must be an object');
  const { properties } = entry.parameterSchema;
  for (const key of Object.keys(data)) {
    if (!Object.hasOwn(properties, key)) throw new Error('Unsupported parameter ' + key + ' on ' + entry.id);
  }
  const settings = {};
  for (const [key, schema] of Object.entries(properties)) {
    const value = Object.hasOwn(data, key) ? data[key] : schema.default;
    if (!Number.isSafeInteger(value) || value < schema.minimum || value > schema.maximum) {
      throw new Error(`${entry.label} ${key} must be an integer from ${schema.minimum} to ${schema.maximum}`);
    }
    settings[key] = value;
  }
  return settings;
}

export function settlementCatalogSource(catalog) {
  return `export const nodeTemplates = ${JSON.stringify([...catalog.templates.values()])};
export const nodeKinds = nodeTemplates.map(template => template.kind);
export const upgradeDocument = document => document;`;
}
