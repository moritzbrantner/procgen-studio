// The built modules of Workflow Editor and Workflow Runner that a project runs its graphs with. Pure, for pages too.
import type { WorkflowRunResult } from '@moritzbrantner/workflow-runner';

/** The modules by their name in the package's `dist`. */
export type WorkflowModules = {
  persistence: typeof import('@moritzbrantner/workflow-editor/persistence');
  compiler: typeof import('@moritzbrantner/workflow-editor/compiler');
  core: typeof import('@moritzbrantner/workflow-editor/core');
  layout: typeof import('@moritzbrantner/workflow-editor/layout');
  index: typeof import('@moritzbrantner/workflow-runner');
};

/** Why a graph did not finish, in the runner's words where it has any. */
export const runFailure = (result: WorkflowRunResult, otherwise: string) =>
  new Error('error' in result && result.error ? result.error.message : otherwise);
