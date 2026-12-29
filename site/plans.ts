import { join } from 'node:path';
import type { WorkflowFile } from '../src/project.ts';
import { buildEditor as buildPathEditor } from '../projects/field-path/project.ts';
import { buildLayoutViewer, type Layout } from '../projects/field-path/viewer.ts';
import { buildEditor as buildWorldEditor } from '../projects/worldgen/project.ts';
import { readPlan } from '../projects/worldgen/producer.ts';
import { buildPlanViewer } from '../projects/worldgen/viewer.ts';

export const plans = {
  worldgen: {
    seedKind: 'worldgen.seed', name: 'World plans', cover: 'worldgen/minimap.png', action: 'Explore maps',
    description: 'Trace a river across the minimap, elevation and road network. Switch between Green Hills and Blue Lake.',
    files: ['request.json', 'manifest.json', 'routes.json', 'heightfield.png', 'minimap.png'],
    editor: buildWorldEditor,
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

export async function readExample(project: keyof typeof plans, directory: string) {
  const plan = plans[project];
  const workflow: WorkflowFile = await Bun.file(join(directory, 'workflow.json')).json();
  const view = await plan.view(directory);
  const source = workflow.document.nodes.find(node => node.kind === plan.seedKind);
  if (!source || String(source.data?.seed) !== view.seed) {
    throw new Error(`The ${project} graph and result have different seeds`);
  }
  return { workflow, ...view };
}
