import {BufferAttribute, Mesh, MeshDepthMaterial, MeshStandardMaterial, RGBADepthPacking, Vector3, type BufferGeometry, type Material, type Object3D} from 'three';
import {grassWind,treeWind,windFrameFields,windMaterialFields,windVertex} from 'engine-wind';
import {vegetationMotionMargin} from 'plant-bounds';

/** The panel's wind controls. `pulse` is when a disturbance started, in the same seconds as `sample`. */
export type WindControls = {direction:HTMLInputElement; pulse:number; profile?:ReturnType<typeof treeWind>};

const impulse = .16;
const gust = .6;

// Reconstruct the producer's normalized _WIND from the editable Blender fields.
// The base of a distant card stays fixed even if it carries a flutter value.
function weights(geometry:BufferGeometry) {
  const {_bend:bend,_flutter:flutter,_gust_phase:phase,position} = geometry.attributes;
  if (!position || !bend || !flutter || !phase || [bend,flutter,phase].some(a=>a.count!==position.count)) throw new Error('Missing plant wind inputs');
  const data = new Uint8Array(4*position.count);
  for (let i=0;i<position.count;i++) {
    const fixed = position.getY(i)<=0;
    const values = [fixed?0:bend.getX(i),fixed?0:flutter.getX(i),phase.getX(i)];
    if (!values.every(Number.isFinite)) throw new Error('Invalid plant wind inputs');
    values.forEach((v,j)=>{ data[4*i+j] = Math.round(255*Math.max(0,Math.min(v,1))); });
  }
  geometry.setAttribute('_wind',new BufferAttribute(data,4,true));
}

const displacement = `
  #include <begin_vertex>
  vec3 rest = (modelMatrix * vec4(transformed,1.)).xyz;
  vec3 origin = modelMatrix[3].xyz;
  mat3 basis = mat3(modelMatrix);
  vec3 face = normalize(transpose(inverse(basis)) * normal);
  vec3 displaced = windDisplace(rest,origin,face,vec4(1.));
  float age = clamp(windGust.z - disturbance,0.,1.);
  float pulse = sin(age*3.14159265) * (1.-age) * (1.-smoothstep(0.,radius,length(origin.xz)));
  displaced.xz += windFrame.xy * pulse * _wind.x * ${impulse};
  transformed += inverse(basis) * (displaced-rest);
`;

export function foliage(root:Object3D,controls:WindControls) {
  const instances:Mesh<BufferGeometry,MeshStandardMaterial>[] = [];
  const scales = new Map<BufferGeometry,number>(), depths = new Map<Material,MeshDepthMaterial>();
  root.updateMatrixWorld(true);
  let height = 0, radius = 0;
  root.traverse(node=>{
    if (!(node instanceof Mesh)) return;
    if (!(node.material instanceof MeshStandardMaterial)) throw new Error('Unexpected plant material on '+node.name);
    const geometry:BufferGeometry = node.geometry;
    if (!scales.has(geometry)) {
      weights(geometry);
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
      height = Math.max(height,geometry.boundingBox?.max.y ?? 0);
    }
    const scale = node.getWorldScale(new Vector3());
    scales.set(geometry,Math.min(scales.get(geometry)??Infinity,scale.x,scale.y,scale.z));
    const {x,z} = node.getWorldPosition(new Vector3());
    radius = Math.max(radius,Math.hypot(x,z));
    instances.push(node);
  });
  // The full level owns the response. A taller impostor must not retune the plant.
  const profile = controls.profile ??= height>3 ? treeWind(height) : grassWind(height);
  const margin = vegetationMotionMargin(profile,{maxStrength:1,maxGustStrength:gust})+impulse;
  for (const [geometry,scale] of scales) {
    if (!(scale>0) || !geometry.boundingSphere) throw new Error('Invalid plant scale');
    geometry.boundingSphere.radius += margin/scale;
  }
  const uniforms = {
    windFrame:{value:[0,0,0,0]},windGust:{value:[1,0,0,0]},
    windMaterial:{value:windMaterialFields(profile)},disturbance:{value:-1e8},
    radius:{value:Math.max(radius,1)},
  };
  function bind(material:Material) {
    material.onBeforeCompile = shader=>{
      Object.assign(shader.uniforms,uniforms);
      shader.vertexShader = '#define LIT_WIND\n#define LIT_WIND_ATTRIBUTE\nuniform float disturbance, radius;\n'+
        windVertex+shader.vertexShader.replace('#include <begin_vertex>',displacement);
    };
    material.needsUpdate = true;
  }
  for (const node of instances) {
    const material = node.material;
    let depth = depths.get(material);
    if (!depth) {
      depth = new MeshDepthMaterial({depthPacking:RGBADepthPacking,map:material.map,
        alphaMap:material.alphaMap,alphaTest:material.alphaTest,side:material.side});
      depths.set(material,depth);
      bind(material);
      bind(depth);
    }
    node.castShadow = node.receiveShadow = true;
    node.customDepthMaterial = depth;
  }
  return {
    sample(seconds:number,strength:number) {
      const a = controls.direction.valueAsNumber*Math.PI/180;
      const [frame,field] = windFrameFields({direction:[Math.cos(a),Math.sin(a)],strength,gustStrength:gust});
      field[2] = seconds;
      uniforms.windFrame.value = frame;
      uniforms.windGust.value = field;
      uniforms.disturbance.value = controls.pulse;
    },
    dispose() { for (const depth of depths.values()) depth.dispose(); },
  };
}
