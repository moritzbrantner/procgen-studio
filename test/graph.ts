// The shape of the graphs the tests read from disk or a run. The editor's own types leave most of a node optional and its
// settings unknown; every graph a project saves has them, and a test that finds one missing fails where it reads it.
import type { RunFile, WorkflowDocument, WorkflowFile, WorkflowNode, WorkflowPort } from '../src/project.ts';

export type SavedNode = Omit<WorkflowNode, 'data'> & {
  kind: string; inputs: WorkflowPort[]; outputs: WorkflowPort[];
  // The settings are JSON whose shape each node's recipe decides, so the tests' own expectations are what checks them.
  data: Record<string, any>;
};
export type SavedGraph = Omit<WorkflowDocument, 'nodes'> & { nodes: SavedNode[] };
export type SavedFile = Omit<WorkflowFile, 'document'> & { document: SavedGraph };

/** What `geometry.json` of a run says of one node and its files. `request` and `summary` are as the producer wrote them. */
export type SavedOutput = { socket: string; key: string; glb: RunFile; sidecar: RunFile; summary: any; description: string; material?: boolean };
export type SavedStep = {
  id: string; label: string; group: string; cache: 'hit' | 'miss'; cacheKey: string; request: any; receipt: RunFile; generationReceipt: RunFile;
  starter?: { source: string }; outputs: SavedOutput[];
};
export type SavedRun = { nodes: SavedStep[]; notices: string[]; [field: string]: any };
