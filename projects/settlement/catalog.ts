import type { WorkflowEditorPortType } from '@moritzbrantner/workflow-editor/core';
import { isRecord, type ProjectTemplate, type WorkflowPort } from '../../src/project.ts';

type FieldType = 'integer' | 'number' | 'boolean';
type Parameter = { type: FieldType; title?: string; description?: string; default: number | boolean; minimum?: number; maximum?: number };
/** One prop of Asset Tooling's `settlement-prop-catalog-v1`. `createSettlementCatalog` checks every field before it is used. */
export type Prop = {
  id: string; key: string; label: string; family: string; triangleBudget: number;
  parameterSchema: { type: string; additionalProperties: boolean; properties: Record<string, Parameter>; 'x-opt-in'?: boolean };
};
export type PropSettings = Record<string, number | boolean>;
export type SettlementCatalog = { entries: Map<string, Prop>; templates: Map<string, ProjectTemplate> };

const assetType: WorkflowEditorPortType = { kind: 'object', properties: { kind: { type: { kind: 'literal', value: 'settlement.asset' } } } };
const output: WorkflowPort = { id: 'asset', label: 'Generated prop', type: assetType };
export const showcase: ProjectTemplate = {
  id: 'settlement.showcase', kind: 'settlement.showcase', label: 'Inspect generated props', category: 'Review', data: {},
  inputs: [{ id: 'assets', label: 'Generated props', type: { kind: 'array', element: assetType }, cardinality: { min: 1 } }],
  outputs: [],
};

export const isObject = isRecord;
const assetId = /^[a-z]+(?:-[a-z]+)*$/;
const furnitureIds = new Set(['table', 'bench', 'stool']);
const furnitureFields: Record<string, FieldType> = {
  seed: 'integer', length: 'number', width: 'number', height: 'number',
  plankCount: 'integer', plankThickness: 'number', beamThickness: 'number',
  taper: 'number', splay: 'number', runner: 'boolean',
};
const numericCheck = (type: FieldType | undefined) => (value: unknown): value is number =>
  type === 'integer' ? Number.isSafeInteger(value) : Number.isFinite(value);
const matchingKeys = (object: object, keys: readonly string[]) => Object.keys(object).every(key => keys.includes(key));

function parameterSchema(asset: Prop) {
  const schema = asset.parameterSchema;
  const furniture = schema?.['x-opt-in'] === true && furnitureIds.has(asset.id);
  if (!isObject(schema) || schema.type !== 'object' || schema.additionalProperties !== false || !isObject(schema.properties) ||
      !matchingKeys(schema, ['type', 'additionalProperties', 'properties', ...(furniture ? ['x-opt-in'] : [])])) {
    throw new Error('Invalid parameter schema for ' + asset.key);
  }
  return { schema, furniture };
}

function inspectorField(asset: Prop, name: string, field: Parameter, furniture: boolean): NonNullable<ProjectTemplate['inspectorFields']>[number] {
  const expected = furniture && Object.hasOwn(furnitureFields, name) ? furnitureFields[name] :
    asset.id === 'vegetable-bed' && name === 'cropSeed' ? 'integer' : undefined;
  const numeric = expected !== 'boolean';
  const check = numericCheck(expected);
  const readOnly = furniture && name === 'runner' && asset.id !== 'table';
  if (!expected || !isObject(field) || field.type !== expected ||
      !matchingKeys(field, ['type', 'title', 'description', 'default', ...(numeric ? ['minimum', 'maximum'] : [])]) ||
      (Object.hasOwn(field, 'title') && (typeof field.title !== 'string' || !field.title.trim())) ||
      (Object.hasOwn(field, 'description') && typeof field.description !== 'string') ||
      (numeric ? !check(field.minimum) || !check(field.maximum) || !check(field.default) ||
        field.default < field.minimum || field.default > field.maximum : typeof field.default !== 'boolean') ||
      (readOnly && field.default !== false)) {
    throw new Error('Unsupported parameter schema for ' + asset.key + '.' + name);
  }
  return {
    path: name, label: field.title ?? (name === 'cropSeed' ? 'Crop seed' : name), kind: numeric ? 'number' : 'boolean',
    defaultValue: field.default, required: true,
    ...(expected === 'integer' ? { integer: true } : {}),
    ...(name === (furniture ? 'length' : 'cropSeed') ? { inlinePort: { direction: 'output' as const, id: output.id } } : {}),
    ...(field.minimum === undefined ? {} : { min: field.minimum }), ...(field.maximum === undefined ? {} : { max: field.maximum }),
    ...(readOnly ? { readOnly: true } : {}),
    ...(field.description === undefined ? {} : { description: field.description }),
  };
}

export function createSettlementCatalog(value: unknown): SettlementCatalog {
  if (!isObject(value) || value.schema !== 'settlement-prop-catalog-v1' || !Array.isArray(value.assets) || !value.assets.length) {
    throw new Error('Unsupported settlement prop catalog schema');
  }
  const entries = new Map<string, Prop>();
  const templates = new Map([[showcase.kind, showcase]]);
  for (const asset of value.assets as Prop[]) {
    if (!isObject(asset) || typeof asset.id !== 'string' || !assetId.test(asset.id) ||
        asset.key !== 'settlement.props.' + asset.id || entries.has(asset.key) ||
        typeof asset.label !== 'string' || !asset.label || typeof asset.family !== 'string' || !asset.family ||
        !Number.isSafeInteger(asset.triangleBudget) || asset.triangleBudget < 1) {
      throw new Error('Invalid settlement prop catalog entry');
    }
    const { schema, furniture } = parameterSchema(asset);
    const fields = Object.entries(schema.properties);
    const inspectorFields = fields.map(([name, field]) => inspectorField(asset, name, field, furniture));
    if (furniture && fields.length !== Object.keys(furnitureFields).length) {
      throw new Error('Incomplete furniture parameter schema for ' + asset.key);
    }
    const data = Object.fromEntries(fields.map(([name, field]) => [name, field.default]));
    entries.set(asset.key, asset);
    templates.set(asset.key, { id: asset.key, kind: asset.key, label: asset.label, category: asset.family,
      data, inputs: [], outputs: [output], inspectorFields });
  }
  return { entries, templates };
}

export function settlementSettings(entry: Pick<Prop, 'id' | 'label' | 'parameterSchema'>, data: unknown): PropSettings {
  if (!isObject(data)) throw new Error('Settlement prop settings must be an object');
  const { properties, 'x-opt-in': optIn } = entry.parameterSchema;
  const keys = Object.keys(data);
  if (optIn && !keys.length) return {};
  for (const key of keys) {
    if (!Object.hasOwn(properties, key)) throw new Error('Unsupported parameter ' + key + ' on ' + entry.id);
  }
  const settings: PropSettings = {};
  for (const [key, schema] of Object.entries(properties)) {
    const value = Object.hasOwn(data, key) ? data[key] : schema.default;
    const { minimum = -Infinity, maximum = Infinity } = schema;
    if (schema.type === 'boolean') {
      if (typeof value !== 'boolean') throw new Error(`${entry.label} ${key} must be a boolean`);
      if (key === 'runner' && entry.id !== 'table' && value) throw new Error(`${entry.label} runner must be false`);
      settings[key] = value;
      continue;
    }
    if (!numericCheck(schema.type)(value) || value < minimum || value > maximum) {
      const expected = schema.type === 'integer' ? 'an integer' : 'a number';
      throw new Error(`${entry.label} ${key} must be ${expected} from ${minimum} to ${maximum}`);
    }
    settings[key] = value;
  }
  return settings;
}

export function settlementCatalogSource(catalog: SettlementCatalog): string {
  return `export const nodeTemplates = ${JSON.stringify([...catalog.templates.values()])};
export const nodeKinds = nodeTemplates.map(template => template.kind);
export const upgradeDocument = document => document;`;
}
