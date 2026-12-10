import type { WorkflowEditorDocument, WorkflowEditorNodeTemplate, WorkflowEditorPort } from '@moritzbrantner/workflow-editor/core';

const planPort: WorkflowEditorPort = { id: 'plan', label: 'House request', type: {
  kind: 'object', properties: { kind: { type: { kind: 'literal', value: 'outpost.request' } } },
} };
export const nodeKinds = ['outpost.house', 'outpost.preview'] as const;
export const nodeTemplates: WorkflowEditorNodeTemplate[] = [
  { id: 'outpost.house', kind: 'outpost.house', label: 'Plan an Outpost house', category: 'House',
    data: { family: 'long-house', entry: 'flush', flooring: 'earth' }, inputs: [], outputs: [planPort],
    inspectorFields: [
      { path: 'family', label: 'House family', kind: 'select', defaultValue: 'long-house', required: true,
        options: [{ value: 'long-house', label: 'Long house' }, { value: 'gable-house', label: 'Gable house' }, { value: 'hall-house', label: 'Hall house' }] },
      { path: 'entry', label: 'Front entry', kind: 'select', defaultValue: 'flush', required: true,
        options: [{ value: 'flush', label: 'Flush' }, { value: 'recessed', label: 'Recessed' }] },
      { path: 'flooring', label: 'Interior floor', kind: 'select', defaultValue: 'earth', required: true,
        options: [{ value: 'earth', label: 'Earth' }, { value: 'planks', label: 'Planks' }] },
    ] },
  { id: 'outpost.preview', kind: 'outpost.preview', label: 'Preview the plan', category: 'House',
    data: {}, inputs: [planPort], outputs: [] },
];
export function upgradeDocument<T extends WorkflowEditorDocument>(document: T): T { return document; }
export function houseSettings(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('House settings are required');
  const data = Object.fromEntries(Object.entries(value));
  if (Object.keys(data).some(key => !['family', 'entry', 'flooring'].includes(key))) throw new Error('Unknown house setting');
  if (!['long-house', 'gable-house', 'hall-house'].includes(data.family)) throw new Error('Choose a house family');
  if (!['flush', 'recessed'].includes(data.entry)) throw new Error('Choose a front entry');
  if (!['earth', 'planks'].includes(data.flooring)) throw new Error('Choose a floor');
  return { family: data.family, entry: data.entry, flooring: data.flooring };
}
export function defaultDocument() {
  return { nodes: nodeTemplates.map((template, index) => ({ id: index ? 'preview' : 'house', kind: template.kind,
    label: template.label, x: index ? 470 : 80, y: 120, inputs: template.inputs ?? [], outputs: template.outputs ?? [], data: template.data })),
    edges: [{ id: 'house-to-preview', sourceNodeId: 'house', sourcePortId: 'plan', targetNodeId: 'preview', targetPortId: 'plan' }],
    viewport: { x: 10, y: 10, zoom: 0.9 } };
}
