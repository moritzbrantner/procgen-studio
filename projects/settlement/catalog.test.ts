import { expect, test } from 'bun:test';
import { createSettlementCatalog, settlementCatalogSource, settlementSettings } from './catalog.ts';

import { fixtureCatalog } from './catalog-fixture.ts';

test('catalog and settings follow producer metadata, including crop seed defaults and range', () => {
  const catalog = createSettlementCatalog(fixtureCatalog);
  expect([...catalog.entries.keys()]).toEqual(fixtureCatalog.assets.map(asset => asset.key));
  const bed = catalog.templates.get('settlement.props.vegetable-bed')!;
  expect(bed.data).toEqual({ cropSeed: 1147 });
  expect(bed.inspectorFields).toEqual([{ path: 'cropSeed', label: 'Crop seed', kind: 'number', integer: true, inlinePort: { direction: 'output', id: 'asset' }, defaultValue: 1147, min: 1, max: 1999, required: true }]);
  expect(catalog.templates.get('settlement.props.bed')!.inspectorFields).toEqual([]);
  expect(settlementSettings(catalog.entries.get(bed.kind)!, {})).toEqual({ cropSeed: 1147 });
  expect(settlementSettings(catalog.entries.get(bed.kind)!, { cropSeed: 1581 })).toEqual({ cropSeed: 1581 });
  expect(() => settlementSettings(catalog.entries.get(bed.kind)!, { cropSeed: 2000 })).toThrow(/integer.*1999/);
  expect(() => settlementSettings(catalog.entries.get('settlement.props.bed')!, { cropSeed: 81 })).toThrow(/unsupported parameter/i);
  expect(settlementCatalogSource(catalog)).toContain('settlement.props.lantern-post');
});

test('rejects unknown producer schema and conflicting catalog identities', () => {
  expect(() => createSettlementCatalog({ ...fixtureCatalog, schema: 'unknown' })).toThrow(/schema/i);
  const bad = structuredClone(fixtureCatalog);
  bad.assets[0]!.key = 'settlement.props.forged';
  expect(() => createSettlementCatalog(bad)).toThrow(/entry/i);
  const unsupported = structuredClone(fixtureCatalog);
  (unsupported.assets[1]!.parameterSchema.properties as Record<string, unknown>).width = { type: 'number', default: 10 };
  expect(() => createSettlementCatalog(unsupported)).toThrow(/unsupported parameter schema/i);
});

test('furniture templates opt in through catalogue defaults while empty saved nodes stay curated', () => {
  const { entries, templates } = createSettlementCatalog(fixtureCatalog);
  const table = entries.get('settlement.props.table')!;
  const template = templates.get(table.key)!;
  expect(template.inspectorFields).toContainEqual({
    path: 'length', label: 'Length', kind: 'number', inlinePort: { direction: 'output', id: 'asset' }, defaultValue: 1.5, min: 0.3, max: 4, required: true,
  });
  expect(template.inspectorFields).toContainEqual({
    path: 'runner', label: 'Runner', kind: 'boolean', defaultValue: false, required: true,
  });
  expect(settlementSettings(table, {})).toEqual({});
  expect(settlementSettings(table, { length: 1.375, runner: true })).toEqual({ ...template.data, length: 1.375, runner: true });
  expect(() => settlementSettings(table, { width: 3 })).toThrow(/width.*0.2.*2/i);
  expect(() => settlementSettings(table, { plankCount: 3.5 })).toThrow(/plankCount.*integer/i);
  expect(() => settlementSettings(table, { runner: 'false' })).toThrow(/runner.*boolean/i);
  expect(() => settlementSettings(table, { material: 'wood' })).toThrow(/unsupported parameter/i);
  expect(() => settlementSettings(entries.get('settlement.props.stool')!, { runner: true })).toThrow(/runner.*false/i);
});

test('rejects invalid catalogue declarations for known furniture properties', () => {
  for (const replacement of [
    { type: 'number', minimum: 0.3, maximum: 4, default: 5 },
    { type: 'number', minimum: 4, maximum: 0.3, default: 1 },
    { type: 'string', default: 'wide' },
  ]) {
    const bad = structuredClone(fixtureCatalog);
    (bad.assets.find(entry => entry.id === 'table')!.parameterSchema.properties as Record<string, unknown>).length = replacement;
    expect(() => createSettlementCatalog(bad)).toThrow(/schema.*table.length/i);
  }
  const bad = structuredClone(fixtureCatalog);
  (bad.assets.find(entry => entry.id === 'bench')!.parameterSchema.properties as Record<string, unknown>).material = { type: 'boolean', default: false };
  expect(() => createSettlementCatalog(bad)).toThrow(/schema.*bench.material/i);
});
