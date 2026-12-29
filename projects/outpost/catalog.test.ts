import { expect, test } from 'bun:test';
import { defaultDocument, designValue, houseRequest, upgradeDocument } from './catalog';
import type { WorkflowDocument, WorkflowFile } from '../../src/project.ts';

test('the bundled workflow connects all design inputs and a model output', async () => {
  const { document }: WorkflowFile = await Bun.file(new URL('./workflow.json', import.meta.url)).json();
  expect(document).toEqual(defaultDocument());
  expect(document.edges.map(({ sourceNodeId, targetNodeId, targetPortId }) =>
    [sourceNodeId, targetNodeId, targetPortId])).toEqual([
    ['roof', 'house', 'roof'],
    ['attachment', 'house', 'attachment'],
    ['layout', 'house', 'layout'],
    ['house', 'model', 'plan'],
  ]);
});

test('connected values override the recipe and missing links leave producer defaults', () => {
  const data = { family: 'long-house', entry: 'recessed', flooring: 'planks' };
  expect(houseRequest(data, {
    roof: designValue('outpost.roof', { roof: 'shingle' }),
    attachment: designValue('outpost.attachment', { attachment: 'side-porch' }),
    layout: designValue('outpost.layout', { layoutSeed: 0 }),
  })).toEqual({
    variant: 'long-house',
    set: { entryProfile: 'recessed', flooring: 'planks', partition: null, roof: 'shingle', attachment: 'side-porch' },
    seeds: { layout: 0 },
  });
  expect(houseRequest(data, {})).toEqual({
    variant: 'long-house',
    set: { entryProfile: 'recessed', flooring: 'planks', partition: null },
  });
});

test('rejects invalid design settings and crossed input values', () => {
  expect(() => designValue('outpost.roof', { roof: 'thatch' })).toThrow(/roof/i);
  expect(() => designValue('outpost.attachment', { attachment: 'side-porch', scale: 1 })).toThrow(/unknown/i);
  for (const layoutSeed of [-1, 0.1, '7', 2147483648]) {
    expect(() => designValue('outpost.layout', { layoutSeed })).toThrow(/seed/i);
  }
  expect(() => houseRequest({ family: 'long-house', entry: 'flush', flooring: 'earth' }, {
    roof: designValue('outpost.attachment', { attachment: 'none' }),
  })).toThrow(/roof/i);
});

test('a connected plank paint overrides only the producer’s plank color', () => {
  const data = { family: 'long-house', entry: 'recessed', flooring: 'planks' };
  const paint = designValue('outpost.plank-paint', { color: '#5b6b7a' });
  expect(houseRequest(data, { paint })).toEqual({
    variant: 'long-house',
    set: { entryProfile: 'recessed', flooring: 'planks', partition: null, 'palette.planks': '#5b6b7a' },
  });
  expect(houseRequest(data, {}).set).not.toHaveProperty('palette.planks');
  expect(() => designValue('outpost.plank-paint', { color: '#5B6B7A' })).toThrow(/lowercase/i);
});

test('older plans gain optional ports while retaining their route and settings', () => {
  const model = defaultDocument();
  const house = model.nodes.find(node => node.kind === 'outpost.house')!;
  const legacy = {
    ...model,
    nodes: [
      { ...house, inputs: [], data: { family: 'gable-house', entry: 'flush', flooring: 'earth' } },
      { id: 'preview', kind: 'outpost.preview', label: 'Preview the plan', x: 470, y: 120, inputs: house.outputs, outputs: [], data: {} },
    ],
    edges: [{ id: 'house-to-preview', sourceNodeId: 'house', sourcePortId: 'plan', targetNodeId: 'preview', targetPortId: 'plan' }],
  } as WorkflowDocument;
  const upgraded = upgradeDocument(legacy);
  expect(upgraded.nodes[0]).toEqual({ ...legacy.nodes[0]!, inputs: house.inputs! });
  expect(upgraded.edges).toEqual(legacy.edges);
  expect(upgradeDocument(upgraded)).toEqual(upgraded);
  const missingPorts = { ...model, nodes: model.nodes.map(node => node.id === 'house' ? { ...node, inputs: [] } : node) };
  expect(upgradeDocument(missingPorts)).toEqual(missingPorts);
});
