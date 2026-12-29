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
