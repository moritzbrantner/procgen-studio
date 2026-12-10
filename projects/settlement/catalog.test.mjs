import { expect, test } from 'bun:test';
import { createSettlementCatalog, settlementCatalogSource, settlementSettings } from './catalog.mjs';

import { fixtureCatalog } from './catalog-fixture.mjs';

test('catalog and settings follow producer metadata, including crop seed defaults and range', () => {
  const catalog = createSettlementCatalog(fixtureCatalog);
  expect([...catalog.entries.keys()]).toEqual(fixtureCatalog.assets.map(asset => asset.key));
  const bed = catalog.templates.get('settlement.props.vegetable-bed');
  expect(bed.data).toEqual({ cropSeed: 1147 });
  expect(bed.inspectorFields).toEqual([{ path: 'cropSeed', label: 'Crop seed', kind: 'number', defaultValue: 1147, min: 1, max: 1999, required: true }]);
  expect(catalog.templates.get('settlement.props.bed').inspectorFields).toEqual([]);
  expect(settlementSettings(catalog.entries.get(bed.kind), {})).toEqual({ cropSeed: 1147 });
  expect(settlementSettings(catalog.entries.get(bed.kind), { cropSeed: 1581 })).toEqual({ cropSeed: 1581 });
  expect(() => settlementSettings(catalog.entries.get(bed.kind), { cropSeed: 2000 })).toThrow(/integer.*1999/);
  expect(() => settlementSettings(catalog.entries.get('settlement.props.bed'), { cropSeed: 81 })).toThrow(/unsupported parameter/i);
  expect(settlementCatalogSource(catalog)).toContain('settlement.props.lantern-post');
});

test('rejects unknown producer schema and conflicting catalog identities', () => {
  expect(() => createSettlementCatalog({ ...fixtureCatalog, schema: 'unknown' })).toThrow(/schema/i);
  const bad = structuredClone(fixtureCatalog);
  bad.assets[0].key = 'settlement.props.forged';
  expect(() => createSettlementCatalog(bad)).toThrow(/entry/i);
  const unsupported = structuredClone(fixtureCatalog);
  unsupported.assets[1].parameterSchema.properties.width = { type: 'number', default: 10 };
  expect(() => createSettlementCatalog(unsupported)).toThrow(/unsupported parameter schema/i);
});
