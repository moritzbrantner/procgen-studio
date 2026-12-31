import { join } from 'node:path';
import type { WorkflowFile } from '../src/project.ts';
import { buildEditor as buildPathEditor } from '../projects/field-path/project.ts';
import { buildLayoutViewer, type Layout } from '../projects/field-path/viewer.ts';
import { buildPageWorker } from '../projects/worldgen/build-page-worker.ts';
import { buildEditor as buildWorldEditor } from '../projects/worldgen/project.ts';
import { readPlan } from '../projects/worldgen/producer.ts';
import { buildPlanViewer } from '../projects/worldgen/viewer.ts';

type Plan = {
  seedKind: string; name: string; cover: string; action: string; description: string; files: string[];
  /** `runInPage` is the address of the project's worker, for a plan that has one. */
  editor(editor: string, runInPage?: string): Promise<(file: object) => string>;
  /** Builds the worker that runs the plan's graphs in the page, into a directory, and returns its file name. */
  worker?: typeof buildPageWorker;
  view(directory: string): Promise<{ html: string; seed: string }>;
};
export type PlanId = 'worldgen' | 'field-path';
export const plans: Record<PlanId, Plan> = {
  worldgen: {
    seedKind: 'worldgen.seed', name: 'World plans', cover: 'worldgen/minimap.png', action: 'Explore maps',
    description: 'Trace a river across the minimap, elevation and road network. Edit the graph and run it in the browser to make a world of your own.',
    files: ['request.json', 'manifest.json', 'routes.json', 'heightfield.png', 'minimap.png'],
    editor: buildWorldEditor,
    worker: buildPageWorker,
    async view(directory: string) {
      const request = await Bun.file(join(directory, 'request.json')).json();
      const manifest = await Bun.file(join(directory, 'manifest.json')).json();
      const world = await readPlan(directory, request, manifest);
      return { html: buildPlanViewer(world), seed: world.manifest.request.seed };
    },
  },
  'field-path': {
    seedKind: 'field-path.wfc', name: 'Farm tracks', cover: 'field-path/layout.png', action: 'Inspect tiles',
    description: 'Find the fixed crossroads in two layouts solved by Wave Function Collapse. Reveal the connections on every tile.',
    files: ['layout.json', 'layout.png'],
    editor: buildPathEditor,
    async view(directory: string) {
      const layout: Layout = await Bun.file(join(directory, 'layout.json')).json();
      if (layout.evaluation.mismatches.length || layout.evaluation.openEdges.length) {
        throw new Error('Cannot show an invalid field-path layout');
      }
      const png = await Bun.file(join(directory, 'layout.png')).bytes();
      return { html: buildLayoutViewer({ png, layout }), seed: layout.seed };
    },
  },
};

export async function readExample(project: PlanId, directory: string) {
  const plan = plans[project];
  const workflow: WorkflowFile = await Bun.file(join(directory, 'workflow.json')).json();
  const view = await plan.view(directory);
  const source = workflow.document.nodes.find(node => node.kind === plan.seedKind);
  if (!source || String(source.data?.seed) !== view.seed) {
    throw new Error(`The ${project} graph and result have different seeds`);
  }
  return { workflow, ...view };
}
