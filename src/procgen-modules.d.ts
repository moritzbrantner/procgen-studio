// The two modules `buildAuthor` supplies when it bundles the editor: the project's catalog and its presentation.
declare module 'procgen:catalog' {
  import type { WorkflowEditorDocument, WorkflowEditorNodeTemplate } from '@moritzbrantner/workflow-editor/core';
  export const nodeKinds: readonly string[];
  export const nodeTemplates: readonly (WorkflowEditorNodeTemplate & { kind: string })[];
  export function upgradeDocument(document: WorkflowEditorDocument): WorkflowEditorDocument;
}
declare module 'procgen:project' {
  const project: import('./author.ts').Presentation;
  export default project;
}
/** Worldgen's producer as WebAssembly, which wasm-pack writes (docs/studio-producer.md in Worldgen). */
declare module 'worldgen-plan-wasm' {
  export class Plan {
    readonly manifest: string;
    file(path: string): Uint8Array<ArrayBuffer> | undefined;
    free(): void;
  }
  export function produce(request: string): Plan;
  export default function load(options: { module_or_path: URL }): Promise<unknown>;
}
