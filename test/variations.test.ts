import { expect, test } from 'bun:test';
import { expandVariations, maxVariations, parseAxisArgument, parseValues } from '../src/variations.ts';

const file = {
  format: '@moritzbrantner/workflow-editor/document',
  version: 1,
  document: {
    nodes: [
      { id: 'relief', label: 'Relief amplitude', kind: 'number', data: { value: 1 }, inputs: [], outputs: [{ id: 'value' }] },
      { id: 'terrain', label: 'Survey terrain', kind: 'terrain', inputs: [{ id: 'reliefAmplitude' }, { id: 'shorelineTrim' }],
        data: { worksSeed: 77, reliefAmplitude: 1, waterBedDepth: 2.4, mode: 'stock', carve: false, nested: { depth: 2 } } },
      { id: 'terrain.copy', label: 'Second terrain', kind: 'terrain', data: { worksSeed: 1 } },
    ],
    edges: [{ id: 'relief-to-terrain', sourceNodeId: 'relief', sourcePortId: 'value', targetNodeId: 'terrain', targetPortId: 'reliefAmplitude' }],
  },
};

test('expands every combination with the last input changing fastest and leaves the source untouched', () => {
  const before = structuredClone(file);
  const { axes, variations } = expandVariations(file, [
    { key: 'terrain.worksSeed', values: '77, 78, 79' },
    { key: 'terrain.shorelineTrim', values: '0..10:10' },
  ]);
  expect(axes.map(axis => axis.values)).toEqual([[77, 78, 79], [0, 10]]);
  expect(variations.map(variation => variation.values)).toEqual([
    { 'terrain.worksSeed': 77, 'terrain.shorelineTrim': 0 }, { 'terrain.worksSeed': 77, 'terrain.shorelineTrim': 10 },
    { 'terrain.worksSeed': 78, 'terrain.shorelineTrim': 0 }, { 'terrain.worksSeed': 78, 'terrain.shorelineTrim': 10 },
    { 'terrain.worksSeed': 79, 'terrain.shorelineTrim': 0 }, { 'terrain.worksSeed': 79, 'terrain.shorelineTrim': 10 },
  ]);
  expect(variations[3]!.label).toBe('worksSeed 78 · shorelineTrim 10');
  const terrain = variations[3]!.file.document.nodes.find(node => node.id === 'terrain')!;
  expect(terrain.data).toMatchObject({ worksSeed: 78, shorelineTrim: 10, waterBedDepth: 2.4 });
  expect(file).toEqual(before);
});

test('matches the longest node ID and keeps each setting type', () => {
  const { variations } = expandVariations(file, [
    { key: 'terrain.copy.worksSeed', values: '2, 3' },
    { key: 'terrain.carve', values: 'true, false' },
    { key: 'terrain.mode', values: 'stock, rebuilt' },
    { key: 'terrain.nested.depth', values: '0.1..0.2:0.1' },
  ]);
  expect(variations).toHaveLength(16);
  expect(variations[0]!.values).toEqual({ 'terrain.copy.worksSeed': 2, 'terrain.carve': true, 'terrain.mode': 'stock', 'terrain.nested.depth': 0.1 });
  expect(variations[15]!.values).toEqual({ 'terrain.copy.worksSeed': 3, 'terrain.carve': false, 'terrain.mode': 'rebuilt', 'terrain.nested.depth': 0.2 });
  expect(variations[15]!.file.document.nodes.find(node => node.id === 'terrain.copy')!.data!.worksSeed).toBe(3);
  // A decimal range has no floating-point drift such as 0.30000000000000004.
  expect(parseValues('0.1..0.3:0.1', 0, 'Depth')).toEqual([0.1, 0.2, 0.3]);
});

test('refuses more than the limit and reports the computed count before baking', () => {
  expect(() => expandVariations(file, [
    { key: 'terrain.worksSeed', values: '1, 2, 3, 4, 5' },
    { key: 'terrain.waterBedDepth', values: '0, 1, 2, 3' },
  ])).toThrow(`These values give 20 variations; the limit is ${maxVariations}`);
  expect(() => parseValues('0..20', 0, 'Seed')).toThrow('Seed: the range gives 21 values; the limit is 16');
});

test('explains connected inputs, unknown settings and invalid values', () => {
  expect(() => expandVariations(file, [{ key: 'terrain.reliefAmplitude', values: '1, 2' }]))
    .toThrow('Survey terrain → reliefAmplitude is connected from Relief amplitude. Vary that node\'s setting instead.');
  expect(() => expandVariations(file, [{ key: 'terrain.colour', values: '1, 2' }])).toThrow('the node has no setting called colour');
  expect(() => expandVariations(file, [{ key: 'quarry.depth', values: '1, 2' }])).toThrow('quarry.depth: no node in this workflow has that ID');
  expect(() => expandVariations(file, [{ key: 'terrain.nested', values: '1, 2' }])).toThrow('only single values can vary');
  expect(() => expandVariations(file, [{ key: 'terrain.worksSeed', values: '77, seventy' }])).toThrow('"seventy" is not a number');
  expect(() => expandVariations(file, [{ key: 'terrain.worksSeed', values: '77, 77' }])).toThrow('each value must appear once');
  expect(() => expandVariations(file, [{ key: 'terrain.carve', values: 'true, maybe' }])).toThrow('use true or false');
  expect(() => expandVariations(file, [{ key: 'terrain.worksSeed', values: '77' }])).toThrow('Give at least two values to compare');
  expect(() => expandVariations(file, [{ key: 'terrain.worksSeed', values: '1,2' }, { key: 'terrain.worksSeed', values: '3,4' }])).toThrow('listed twice');
  expect(() => expandVariations(file, [{ key: 'terrain.__proto__.x', values: '1,2' }])).toThrow('invalid setting path');
  expect(() => parseValues('5..1', 0, 'Seed')).toThrow('must not run backwards');
});

test('reads CLI arguments', () => {
  expect(parseAxisArgument('terrain.shorelineTrim=0,10')).toEqual({ key: 'terrain.shorelineTrim', values: '0,10' });
  expect(() => parseAxisArgument('terrain.shorelineTrim')).toThrow('expected node.setting=values');
});
