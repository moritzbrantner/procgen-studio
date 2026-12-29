import { expect, test } from 'bun:test';
import { adoptCompositions, expandModules, expose, localCopy, makeModule, moduleOf, replaceShared, townHouse, wrapBranch, type ModuleNode } from '../projects/geometry/modules.ts';
import house from '../projects/geometry/house.workflow.json' with { type: 'json' };
import type { WorkflowDocument, WorkflowNode, WorkflowPort } from '../src/project.ts';

/** A module as the tests write it: its node always has settings, and a module's node holds its definition in them. */
type Part = Omit<ModuleNode, 'data'> & { data: ModuleNode['data'] & Record<string, unknown> };
// The import reads the JSON's texts as any text, so its port types and formats are not the editor's literal ones.
const parts = house.document as unknown as WorkflowDocument;
const get = (graph: WorkflowDocument,id: string | undefined) => graph.nodes.find(n => n.id === id) as Part;
const port = (node: string,key: string) => get(parts,node).inputs.find(p => p.id === key) as WorkflowPort;
const cottage = (id: string, width: number) => townHouse({ id, label:id, x:0, y:0, inputs:[port('plan','width'),port('plan','floor_height'),port('door','relief')],
  data:{width,floor_height:3,relief:1.2} }, parts);
const flat = (...nodes: WorkflowNode[]) => expandModules({nodes,edges:[]}).document;

test('a house drives its plan and window sizes but leaves the independent door alone', () => {
  const parent = cottage('cottage',11);
  const expanded = flat(parent);
  expect(expanded.nodes).toHaveLength(14);
  expect(get(expanded,'plan').data.width).toBe(11);
  expect(get(expanded,'door').data.width).toBe(.41);
  expect(get(expanded,'window').data.width).toBeCloseTo(.9,6);
  expect(get(expanded,'wide-window').data.width).toBeCloseTo(2.01,6);
  expect(get(expanded,'gable-window').data.height).toBeCloseTo(1.365,6);
  expect(get(expanded,'timber').data.relief).toBe(1.2);
  expect(get(expanded,'cottage').kind).toEndWith('join-parts');
});

test('exposing a setting updates all linked instances while copies and overrides stay independent', () => {
  const a = cottage('a',7), b = cottage('b',14), c = { ...localCopy(b), id:'c' };
  const exposed = expose(moduleOf(a),'window','shutters',true);
  const graph = replaceShared({nodes:[a,b,c],edges:[]},a.kind,exposed);
  expect(graph.nodes.map(n => [n.data!.width,n.data!.shutters])).toEqual([[7,false],[14,false],[14,undefined]]);
  graph.nodes[0]!.data!.shutters = true;
  const {document,ids} = expandModules(graph,['a']);
  expect(get(document,ids.get('window')).data.shutters).toBe(true);
  expect(document.nodes.filter(n => n.data!.shutters)).toHaveLength(1);
  expect(new Set(document.nodes.map(n => n.id)).size).toBe(42);
});

test('grouping keeps shared upstream outputs and reconnects inputs at the exact original sockets', () => {
  const grouped = wrapBranch(parts,'timber','Frame');
  expect(get(grouped,'windows')).toBeDefined();
  const expanded = expandModules(grouped).document;
  const wires = (doc: WorkflowDocument) => doc.edges.map(({sourceNodeId,sourcePortId,targetNodeId,targetPortId}) =>
    [sourceNodeId,sourcePortId,targetNodeId,targetPortId].join('/')).sort();
  expect(wires(expanded)).toEqual(wires(parts));
  const disconnected = structuredClone(grouped);
  get(disconnected,'timber').data.$module.bindings = [];
  expect(() => expandModules(disconnected)).toThrow('Invalid workflow ports');
});

test('a native selection can expose independent outputs from separate internal nodes', () => {
  const branches = ['window','wide-window'].map(id => get(parts,id));
  const composition = { nodes:branches,edges:[],inputBoundaries:[],outputBoundaries:branches.map(n => ({
    wrapperPortId:'out-'+n.id, nodeId:n.id, portId:'mesh',
  })) };
  const graph = adoptCompositions({ nodes:[{id:'pair',label:'Pair',kind:'composed',composition} as Partial<WorkflowNode> as WorkflowNode,get(parts,'windows')],
    edges:branches.map(n => ({id:n.id,sourceNodeId:'pair',sourcePortId:'out-'+n.id,targetNodeId:'windows',targetPortId:n.id.replace('-','_')})) });
  expect(moduleOf(get(graph,'pair')).graph.nodes).toHaveLength(2);
  const {document} = expandModules(graph);
  expect(document.edges.map(e => [e.sourceNodeId,e.sourcePortId,e.targetPortId])).toEqual([['pair','mesh','window'],['wide-window','mesh','wide_window']]);
});

test('recursive definitions, missing outputs and internally driven exposed ports are refused', () => {
  const base = cottage('a',8);
  const recursive = makeModule({id:'b',label:'B'} as WorkflowNode, {graph:{nodes:[base],edges:[]},root:'a',bindings:[]},base.kind);
  expect(() => flat(recursive)).toThrow('recursive');
  expect(() => makeModule(base,{...moduleOf(base),root:'absent'})).toThrow('Missing workflow part');
  expect(() => makeModule(base,expose(moduleOf(base),'door','bays',true))).toThrow('before wiring');
});

test('compact houses preserve secondary settings and Blender float32 frame dimensions', () => {
  const node = {id:'home',label:'Home',inputs:[port('plan','width'),port('plan','floor_height'),port('window','reveal')],
    data:{width:11,floor_height:2.4,reveal:.11}} as Partial<WorkflowNode> as WorkflowNode;
  const compact = townHouse(node,parts,{compact:true});
  expect(compact.inputs.map(p => p.id)).toEqual(['width','floor_height']);
  const graph = flat(compact);
  expect(graph).toEqual(flat(townHouse(node,parts)));
  expect(get(graph,'window').data.reveal).toBe(.11);
  expect(get(graph,'wide-window').data.frame).toBe(Math.fround(Math.fround(2.4) * Math.fround(.094)));
});
