// Feed the same artist-editable groups to the normal assembly editor, Blender bridge and stock build.
import type { Connection, PartList, PartNode, Settings } from '../family-document.ts';

/** A blank piece of stock and the finishing groups that follow it. */
type Example = { id: string; name: string; source: string; collision?: boolean; stock: Settings; steps: [group: string, settings: Settings][] };

export function techniqueExamples(): PartList[] {
  const examples: Example[] = [
    {
      id:'service-panel', name:'Enamel service panel', source:'Cut Stock', collision:true,
      stock:{size:[1.6,.12,1.6],centre:[0,0,.8],finish:9},
      steps:[
        ['Remove Hidden Faces',{direction:[0,1,0]}],
        ['Box Projection UV',{tile:1.6,offset:[-.8,-.06,0]}],
        ['Rain Streaks',{strength:.63}],['Soot Deposits',{strength:.34}],
        ['Raised Trim',{strength:.87}],['Warning Decal',{strength:1}],
      ],
    },
    {
      id:'copper-sleeve', name:'Worn copper sleeve', source:'Bored Stock', collision:true,
      stock:{size:[.72,.72,1],centre:[0,0,.5],sides:12,bore:.66,finish:10},
      steps:[
        ['Smooth By Angle',{angle:42}],['Trim Sheet UV',{start:.2,height:.55,repeats:2}],
        ['Metal Oxidation',{strength:.92}],['Surface Scratches',{strength:.86}],['Edge Wear',{strength:.8}],
      ],
    },
    {
      id:'reed-blade', name:'Flexible reed blade', source:'Cut Stock',
      stock:{size:[.068,.011,1.3],taper:.08,centre:[0,0,.65],finish:18},
      steps:[['Wind Weights',{height:1.3,flutter:.48,phase:.34}]],
    },
  ];
  return examples.map(({id,name,source,stock,steps,collision}) => {
    const nodes: PartNode[] = [{id:'blank',label:source,group:source,settings:stock,x:0,y:0}];
    const connections: Connection[] = [];
    let last = 'blank';
    for (const [i,[group,settings]] of steps.entries()) {
      const key = i===steps.length-1 ? 'display' : group.toLowerCase().replaceAll(' ','-');
      connections.push([last+'.mesh',key+'.part']);
      last = key;
      nodes.push({id:key,label:group,group,settings,x:(i+1)*335,y:0});
    }
    if (collision) {
      nodes.push({id:'collision',group:'Part Bounds',label:'Solid bounds',settings:{},x:335,y:335});
      connections.push(['blank.mesh','collision.part']);
    }
    return { id,name,nodes,connections,exportedAt:'2026-12-26T00:00:00.000Z' };
  });
}
