import type { ProjectTemplate } from '../../src/project.ts';
import type { WorkflowEditorDocument, WorkflowEditorPort, WorkflowEditorPortType } from '@moritzbrantner/workflow-editor/core';

const families = [
  { value: 'long-house', label: 'Long house' },
  { value: 'gable-house', label: 'Gable house' },
  { value: 'hall-house', label: 'Hall house' },
] as const;
const entries = [
  { value: 'flush', label: 'Flush' },
  { value: 'recessed', label: 'Recessed' },
] as const;
const floors = [
  { value: 'earth', label: 'Earth' },
  { value: 'planks', label: 'Planks' },
] as const;
const roofs = [
  { value: 'shingle', label: 'Shingle' },
  { value: 'slate', label: 'Slate' },
] as const;
const attachments = [
  { value: 'none', label: 'None' },
  { value: 'side-porch', label: 'Side porch' },
] as const;
const maxLayoutSeed = 2 ** 31 - 1;
const paintPattern = /^#[0-9a-f]{6}$/;

function taggedPort(id: string, label: string, kind: string, value?: { key: string; type: WorkflowEditorPortType }): WorkflowEditorPort {
  return {
    id,
    label,
    type: {
      kind: 'object',
      properties: {
        kind: { type: { kind: 'literal', value: kind } },
        ...(value && { [value.key]: { type: value.type } }),
      },
    },
  };
}

function choiceType(options: readonly { value: string }[]): WorkflowEditorPortType {
  return { kind: 'union', types: options.map(({ value }) => ({ kind: 'literal', value })) };
}

const roofPort = taggedPort('roof', 'Roof material', 'outpost.roof', { key: 'roof', type: choiceType(roofs) });
const attachmentPort = taggedPort('attachment', 'Side attachment', 'outpost.attachment', { key: 'attachment', type: choiceType(attachments) });
const layoutPort = taggedPort('layout', 'Layout seed', 'outpost.layout', { key: 'layoutSeed', type: { kind: 'number' } });
const paintPort = taggedPort('paint', 'Plank paint', 'outpost.plank-paint', { key: 'color', type: { kind: 'string' } });
const planPort = taggedPort('plan', 'House request', 'outpost.request');
const houseInputs = [roofPort, attachmentPort, layoutPort, paintPort].map(port => ({ ...port, optional: true }));

const houseDefaults = { family: 'long-house', entry: 'recessed', flooring: 'planks' };
const roofDefaults = { roof: 'slate' };
const attachmentDefaults = { attachment: 'side-porch' };
const layoutDefaults = { layoutSeed: 7 };
const paintDefaults = { color: '#5b6b7a' };

const templates: Record<'roof' | 'attachment' | 'layout' | 'paint' | 'house' | 'model' | 'preview', ProjectTemplate> = {
  roof: {
    id: 'outpost.roof', kind: 'outpost.roof', label: 'Roof material', category: 'House design',
    data: roofDefaults, inputs: [], outputs: [roofPort],
    inspectorFields: [{ path: 'roof', inlinePort: { direction: 'output', id: 'roof' }, label: 'Roof material', kind: 'select', defaultValue: roofDefaults.roof, required: true, options: roofs }],
  },
  attachment: {
    id: 'outpost.attachment', kind: 'outpost.attachment', label: 'Side attachment', category: 'House design',
    data: attachmentDefaults, inputs: [], outputs: [attachmentPort],
    inspectorFields: [{ path: 'attachment', inlinePort: { direction: 'output', id: 'attachment' }, label: 'Side attachment', kind: 'select', defaultValue: attachmentDefaults.attachment, required: true, options: attachments }],
  },
  layout: {
    id: 'outpost.layout', kind: 'outpost.layout', label: 'Layout seed', category: 'House design',
    data: layoutDefaults, inputs: [], outputs: [layoutPort],
    inspectorFields: [{ path: 'layoutSeed', inlinePort: { direction: 'output', id: 'layout' }, integer: true, label: 'Layout seed', kind: 'number', defaultValue: layoutDefaults.layoutSeed, required: true, min: 0, max: maxLayoutSeed,
      description: 'Places windows on walls where the house family specifies a window count.' }],
  },
  paint: {
    id: 'outpost.plank-paint', kind: 'outpost.plank-paint', label: 'Plank paint', category: 'House design',
    data: paintDefaults, inputs: [], outputs: [paintPort],
    inspectorFields: [{ path: 'color', label: 'Paint color', kind: 'text', defaultValue: paintDefaults.color, required: true,
      pattern: paintPattern.source, placeholder: '#rrggbb',
      description: 'Use lowercase #rrggbb for the door, shutters, gable louvres, and roof boards.' }],
  },
  house: {
    id: 'outpost.house', kind: 'outpost.house', label: 'Plan an Outpost house', category: 'House',
    data: houseDefaults, inputs: houseInputs, outputs: [planPort],
    inspectorFields: [
      { path: 'family', label: 'House family', kind: 'select', defaultValue: houseDefaults.family, required: true, options: families },
      { path: 'entry', label: 'Front entry', kind: 'select', defaultValue: houseDefaults.entry, required: true, options: entries },
      { path: 'flooring', label: 'Interior floor', kind: 'select', defaultValue: houseDefaults.flooring, required: true, options: floors },
    ],
  },
  model: {
    id: 'outpost.model', kind: 'outpost.model', label: 'Build the house model', category: 'House',
    data: {}, inputs: [planPort], outputs: [],
  },
  preview: {
    id: 'outpost.preview', kind: 'outpost.preview', label: 'Preview the plan', category: 'House',
    data: {}, inputs: [planPort], outputs: [],
  },
};

export const nodeTemplates = Object.values(templates);
export const nodeKinds = nodeTemplates.map(template => template.kind);

export function upgradeDocument(document: WorkflowEditorDocument): WorkflowEditorDocument {
  if (!document.nodes.every(node => node.kind === 'outpost.house' || node.kind === 'outpost.preview')) return document;
  return {
    ...document,
    nodes: document.nodes.map(node => node.kind === 'outpost.house' && !node.inputs?.length
      ? { ...node, inputs: houseInputs }
      : node),
  };
}

function settings(value: unknown, expected: readonly string[], label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} settings are required`);
  const data = Object.fromEntries(Object.entries(value));
  if (Object.keys(data).some(key => !expected.includes(key))) throw new Error(`Unknown ${label.toLowerCase()} setting`);
  return data;
}

function choice<T extends string>(value: unknown, options: readonly { value: T }[], message: string): T {
  const match = options.find(option => option.value === value);
  if (!match) throw new Error(message);
  return match.value;
}

export function houseSettings(value: unknown) {
  const data = settings(value, ['family', 'entry', 'flooring'], 'House');
  return {
    family: choice(data.family, families, 'Choose a house family'),
    entry: choice(data.entry, entries, 'Choose a front entry'),
    flooring: choice(data.flooring, floors, 'Choose a floor'),
  };
}

function layoutSeedValue(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > maxLayoutSeed) {
    throw new Error(`Layout seed must be an integer from 0 to ${maxLayoutSeed}`);
  }
  return value;
}

function paintValue(value: unknown): string {
  if (typeof value !== 'string' || !paintPattern.test(value)) throw new Error('Plank paint must be a lowercase #rrggbb sRGB color');
  return value;
}

export function designValue(kind: string, value: unknown) {
  switch (kind) {
    case 'outpost.roof':
      return { kind, roof: choice(settings(value, ['roof'], 'Roof').roof, roofs, 'Choose a roof material') };
    case 'outpost.attachment':
      return { kind, attachment: choice(settings(value, ['attachment'], 'Attachment').attachment, attachments, 'Choose a side attachment') };
    case 'outpost.layout':
      return { kind, layoutSeed: layoutSeedValue(settings(value, ['layoutSeed'], 'Layout').layoutSeed) };
    case 'outpost.plank-paint':
      return { kind, color: paintValue(settings(value, ['color'], 'Plank paint').color) };
    default:
      throw new Error(`Unknown design node ${kind}`);
  }
}

function connectedSetting(value: unknown, kind: string, key: string, label: string) {
  const data = settings(value, ['kind', key], label);
  if (data.kind !== kind) throw new Error(`Connect a ${label.toLowerCase()} value`);
  return data[key];
}

export function houseRequest(data: unknown, inputs: Record<string, unknown>) {
  const { family, entry, flooring } = houseSettings(data);
  return {
    variant: family,
    set: {
      entryProfile: entry, flooring, partition: null,
      ...(inputs.roof !== undefined && {
        roof: choice(connectedSetting(inputs.roof, 'outpost.roof', 'roof', 'Roof'), roofs, 'Choose a roof material'),
      }),
      ...(inputs.attachment !== undefined && {
        attachment: choice(connectedSetting(inputs.attachment, 'outpost.attachment', 'attachment', 'Attachment'), attachments, 'Choose a side attachment'),
      }),
      ...(inputs.paint !== undefined && {
        'palette.planks': paintValue(connectedSetting(inputs.paint, 'outpost.plank-paint', 'color', 'Plank paint')),
      }),
    },
    ...(inputs.layout !== undefined && {
      seeds: { layout: layoutSeedValue(connectedSetting(inputs.layout, 'outpost.layout', 'layoutSeed', 'Layout seed')) },
    }),
  };
}

export function defaultDocument(): WorkflowEditorDocument {
  const positions = [
    { id: 'roof', x: 45, y: 85 },
    { id: 'attachment', x: 45, y: 290 },
    { id: 'layout', x: 45, y: 495 },
    { id: 'house', x: 435, y: 220 },
    { id: 'model', x: 825, y: 220 },
  ] as const;
  return {
    nodes: positions.map(position => {
      const { kind, label, inputs, outputs, data } = templates[position.id];
      return { ...position, kind, label, inputs, outputs, data };
    }),
    edges: [
      ...[roofPort, attachmentPort, layoutPort].map(({ id }) => ({
        id: `${id}-to-house`, sourceNodeId: id, sourcePortId: id, targetNodeId: 'house', targetPortId: id,
      })),
      { id: 'house-to-model', sourceNodeId: 'house', sourcePortId: 'plan', targetNodeId: 'model', targetPortId: 'plan' },
    ],
    viewport: { x: 10, y: 10, zoom: 0.82 },
  };
}
