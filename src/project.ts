// What a project adapter gives the Studio. The CLI, the local server and the batch runner use only this.
import type { WorkflowEditorDocument, WorkflowEditorNodeTemplate } from '@moritzbrantner/workflow-editor/core';
import type { WorkflowEditorDocumentFile } from '@moritzbrantner/workflow-editor/persistence';
import type { ParseArgsOptionsConfig } from 'node:util';
import type { AssetOutput } from './asset-downloads.ts';

export type WorkflowDocument = WorkflowEditorDocument;
export type WorkflowNode = WorkflowDocument['nodes'][number];
export type WorkflowEdge = WorkflowDocument['edges'][number];
export type WorkflowPort = NonNullable<WorkflowNode['inputs']>[number];
/** A saved graph. The adapter's `compile` checks everything a file from outside claims. */
export type WorkflowFile = WorkflowEditorDocumentFile;

/** A palette entry with everything an adapter compares a saved node against. */
export type ProjectTemplate = WorkflowEditorNodeTemplate & {
  kind: string; data: Record<string, unknown>; inputs: WorkflowPort[]; outputs: WorkflowPort[];
};
/** A file of a run as its receipt lists it, by its path in the run's directory. */
export type RunFile = { path: string; sha256: string; byteLength: number };
/** The fields every adapter's receipt has. A saved one is unchecked, so nothing in it is certain. */
export type SavedReceipt = { schema?: unknown; evidence?: { runId?: unknown }; files?: RunFile[] };

export type Notify = (line: string) => void;
export type RunOptions = { signal?: AbortSignal | undefined };
export type Metrics = Record<string, string | number | boolean>;
/** The flags a person gave, by name. An adapter reads the ones it declares in `options`. */
export type StudioValues = Record<string, string | boolean | (string | boolean)[] | undefined>;

/** A finished run whose files match its receipt. Paths are the ones the local server serves. */
export type CompletedRun = {
  status: 'succeeded';
  events: string[];
  viewer: string;
  receipt: string;
  offline?: string;
  assetOutputs?: AssetOutput[];
};

export type CompiledWorkflow = { file: WorkflowFile };

export type BlendExchange<Compiled extends CompiledWorkflow> = {
  /** The largest .blend the server accepts, in bytes. */
  limit: number;
  read(bytes: Uint8Array): Promise<{ files: WorkflowFile[]; mode: string }>;
  write(compiled: Compiled): Promise<{ bytes: Uint8Array<ArrayBuffer>; mode: string }>;
};

export type PreviewOptions = { signal: AbortSignal; notify: Notify };

export type Project<Compiled extends CompiledWorkflow = CompiledWorkflow> = {
  out: string;
  /** The graph the Studio opens when no other is named. */
  workflow: string;
  maxDocumentBytes: number;
  supportsCancellation?: boolean | undefined;
  maxConcurrentBakes?: number;
  /** The editor page with this file embedded: a saved graph, or another document the project's editor opens. */
  author(file: object): string;
  compile(text: string): Compiled | Promise<Compiled>;
  /** Runs the graph and returns the run's directory. */
  bake(compiled: Compiled, id: string, notify?: Notify, options?: RunOptions): Promise<string>;
  completed(id: string): Promise<CompletedRun | undefined>;
  metrics?(id: string): Promise<Metrics>;
  offline?(id: string, assetOutputs: AssetOutput[] | undefined): string | Promise<string>;
  offlineFilename?: string;
  publish?(id: string, request: { release: string; dryRun: boolean }, notify?: Notify, options?: RunOptions): Promise<string>;
  blend?: BlendExchange<Compiled> | undefined;
  /** One node and what it depends on, made outside the runs. */
  preview?(text: string, node: string, options: PreviewOptions): Promise<unknown>;
  previews?: string;
  previewViewer?(): string | Promise<string>;
};

/** A project whose `compile` answers at once. The adapters are; the Studio also takes one that has to wait. */
export type DirectProject<Compiled extends CompiledWorkflow> = Omit<Project<Compiled>, 'compile'> & { compile(text: string): Compiled };

export type ProjectAdapter = {
  options?: ParseArgsOptionsConfig;
  openProject(values: StudioValues, studio: string): Promise<Project>;
};

export const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error);
/** A flag that takes one text, or nothing when it was not given. */
export const textFlag = (values: StudioValues, name: string) => {
  const value = values[name];
  return typeof value === 'string' ? value : undefined;
};
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
/** Whether a file operation failed because the file is not there. */
export const isMissingFile = (error: unknown) => error instanceof Error && 'code' in error && error.code === 'ENOENT';
