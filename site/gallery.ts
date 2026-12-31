import { plans } from './plans.ts';

export type Example = { name: string; cover: string; description: string; hint: string; download?: string };
export const examples = {
  r077: {
    name: 'Greyhaven’s wooded hills', cover: 'covers/greyhaven.jpg', download: 'greyhaven-r077.html',
    description: 'Look around a generated village, forest and cave in 3D, or take the guided walk.',
    hint: 'Drag to look around. Scroll or pinch to zoom. “Walk from town to the cave” starts a guided walk.',
  },
  furniture: {
    name: 'Cottage furniture', cover: 'covers/furniture.jpg',
    description: 'Turn the carved bed, chair and trestle table on a one-metre grid. Download the models individually.',
    hint: 'Drag to turn, scroll or pinch to zoom. Bed, table and chair have models here. The other names are props the generator can also build.',
  },
  outpost: {
    name: 'Outpost longhouse', cover: 'covers/house.jpg',
    description: 'Lift the slate roof to see the rooms, then switch to the floor plan and check the porch.',
    hint: 'Drag to turn, scroll or pinch to zoom. “Hide roof” shows the rooms inside.',
  },
} satisfies Record<string, Example>;
export type ExampleId = keyof typeof examples;
export const exampleOf = (id: ExampleId): Example => examples[id];

// Each study pairs the original review images with the graph a visitor can run locally.
type Shot = [file: string, caption: string];
type Study = {
  id: string;
  name: string;
  description: string;
  project: 'geometry' | 'foliage' | 'assemblies';
  section: string;
  shots: [Shot, ...Shot[]];
};

export const brasswater: Study = {
  id: 'brasswater', name: 'Brasswater waterfront', project: 'assemblies', section: 'build-and-extend',
  description: 'The waterfront reuses the same fittings at several scales. Open the linked library to explore the parts of Brasswater Exchange, the clock tower at the centre of the quay.',
  shots: [
    ['Waterfront.webp', 'Street lamps, windows and railings repeat across the waterfront. The clock face on the tower also appears at street level.'],
    ['Inside.webp', 'A view inside the two-storey Furnace Row house. The interior version leaves space for a staircase.'],
    ['Hardware.webp', 'The machinery library includes individual gears, fasteners and a valve wheel alongside complete machines.'],
  ],
};

export const studies: Study[] = [
  {
    id: 'woodland', name: 'Woodland layers', project: 'geometry', section: 'world-assets',
    description: 'Scatter trees and undergrowth separately on the same slope. Change one seed to move just that layer.',
    shots: [
      ['changeover-woodland-tree.jpg', 'The trees before and after the switch to the Tree group, with real leaves on their cards. They stand in the same places.'],
      ['woodland-leaves.jpg', 'A crown from near: the earlier tree, the Tree group with plain cards, and with sprigs of hornbeam from Dress Leaves.'],
      ['changeover-woodland-plants.jpg', 'The canopy stays in place as the ground plants change. The lower view uses the Plant group. Both views still have the earlier trees.'],
      ['changeover-woodland-understory.jpg', 'With the trees hidden, compare the spacing and leaf shapes of the understory.'],
    ],
  },
  {
    id: 'badlands', name: 'Canyons and volcanoes', project: 'geometry', section: 'change-a-node-over-to-another-group',
    description: 'Compare three ways to shape a terrain mesh and see where lava and canyon floors get their own material.',
    shots: [
      ['changeover-volcano-close.jpg', 'The crater in close-up. The orange material follows cracks down the slope.'],
      ['changeover-canyon-volcano-badlands.jpg', 'Canyon, mesa and volcano. The top row shows the earlier Infinigen versions and the bottom row shows the replacement groups.'],
      ['changeover-canyon-close.jpg', 'The canyon floor has a separate material from its steep walls.'],
    ],
  },
  {
    id: 'house', name: 'Town house in parts', project: 'geometry', section: 'a-house-from-its-parts',
    description: 'Follow a house plan through fourteen nodes, then see how a window change affects the whole façade.',
    shots: [
      ['house-one-node-graph-other-windows.jpg', 'From left to right, the single Town House node, the assembled house and the assembly with different windows.'],
      ['house-graph.jpg', 'The plan feeds the walls, framing and roof. The final node joins the pieces.'],
    ],
  },
  {
    id: 'trees', name: 'Oak at a distance', project: 'foliage', section: 'build-and-compare-production-broadleaf-trees',
    description: 'Compare two levels of detail from a saved tree inspection, then isolate the trunk’s collision shape.',
    shots: [
      ['oak.png', 'This oak uses 7,164 triangles up close. The graph opens the tree kit installed locally, which can differ from this snapshot.'],
      ['oak-lod2.png', 'At level two the crown simplifies and the whole oak uses 389 triangles.'],
      ['oak-collision.png', 'The orange hull around the trunk uses just 12 vertices and 20 triangles.'],
    ],
  },
  {
    id: 'garden', name: 'Garden variations', project: 'geometry', section: 'change-a-node-over-to-another-group',
    description: 'Compare flower seeds and petal angles, then see how the bench changes with a new back and slat shape.',
    shots: [
      ['changeover-garden-flower-close.jpg', 'The flower before and after the switch to the Flower group.'],
      ['changeover-garden-flower-alternatives.jpg', 'The reference flower, seeds 42, 15, 33 and 29, then seed 42 with the outer angle set to 60°.'],
      ['changeover-garden-bench-alternatives.jpg', 'The reference bench, the seeded bench, a new back and finally a different slat shape.'],
    ],
  },
  {
    id: 'baked-cliffs', name: 'Baked cliffs', project: 'geometry', section: 'simplify-and-bake-in-the-graph',
    description: 'Follow a rock field from the full mesh to a simpler one with surface detail baked into texture maps.',
    shots: [
      ['baked-cliffs-stages.jpg', 'From left to right, the original rocks, the simplified mesh and the mesh with its baked maps.'],
      ['baked-cliffs.png', 'Rock Field, Simplify Mesh and Bake Maps connected in Studio.'],
    ],
  },
];

type Card = { id: string; name: string; cover: string; description: string; action: string; graph?: 'download' | 'none' };
const text = Bun.escapeHTML;
function card({ id, name, cover, description, action, graph }: Card) {
  const link = {
    download: `<a href="${id}/${id}.workflow.json" download>Download graph</a>`,
    edit: `<a href="${id}/workflow.html">Edit graph</a>`,
    none: '',
  }[graph ?? 'edit'];
  return `<article id="example-${id}">
    <a class="image-link" href="${id}/" aria-label="${text(name)} — ${action}">
      <img src="${cover}" alt="" loading="lazy" width="600" height="340">
    </a>
    <h3>${text(name)}</h3><p>${text(description)}</p>
    <div class="actions"><a href="${id}/">${action}</a>${link}</div>
  </article>`;
}

export function renderGallery() {
  const interactive: Card[] = [
    ...Object.entries(plans).map(([id, plan]) => ({ id, ...plan })),
    { id: 'assemblies', name: 'Brasswater and game parts', cover: 'covers/assemblies.png', action: 'Edit linked assemblies', graph: 'none',
      description: 'Open a clock tower, a gear or a railway signal. Follow a shared part to see where else it appears.' },
    { ...examples.outpost, id: 'outpost', action: 'View in 3D' },
    { ...examples.furniture, id: 'furniture', action: 'View in 3D' },
    { id: 'forest', name: 'Forest inspection', cover: 'covers/forest.jpg', action: 'Compare renders', graph: 'none',
      description: 'Drag the divider across a hillside with and without forest cover. Highlight the changed pixels and export review notes.' },
  ];
  return `<section id="inspect"><h2>Interactive examples</h2><div class="projects">${interactive.map(card).join('')}</div></section>
    <section id="compare"><h2>Visual comparisons</h2><div class="projects">${studies.map(study =>
      card({ ...study, cover: study.id + '/' + study.shots[0][0], action: 'Compare views', ...(study.project === 'foliage' ? { graph: 'download' } : {}) })).join('')}</div></section>`;
}

export function studyContent({ id, name, description, project, section, shots }: Study) {
  const instructions = project === 'assemblies' ? 'geometry/steampunk' : project;
  const graph = project === 'assemblies'
    ? '<a class="primary" href="../assemblies/">Edit linked assemblies</a>'
    : `${project === 'geometry' ? '<a class="primary" href="workflow.html">Edit graph</a>' : ''}
      <a href="${id}.workflow.json" download>Download graph</a>`;
  return `<h1>${text(name)}</h1><p>${text(description)}</p>
    <div class="actions">${graph}
      <a href="https://github.com/moritzbrantner/procgen-studio/blob/main/projects/${instructions}/README.md#${section}">Build locally</a>
    </div>
    ${shots.map(([file, caption]) => `<figure><a href="${file}"><img src="${file}" alt="${text(caption)}"></a><figcaption>${text(caption)}</figcaption></figure>`).join('')}`;
}
