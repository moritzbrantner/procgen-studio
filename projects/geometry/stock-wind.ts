import {BufferAttribute, MeshDepthMaterial, RGBADepthPacking, Vector3} from 'three';
import {grassWind,treeWind,windFrameFields,windMaterialFields,windVertex} from 'engine-wind';
import {vegetationMotionMargin} from 'plant-bounds';

const impulse = .16;
const gust = .6;

// Reconstruct the producer's normalized _WIND from the editable Blender fields.
// The base of a distant card stays fixed even if it carries a flutter value.
function weights(geometry) {
  const {_bend:bend,_flutter:flutter,_gust_phase:phase,position} = geometry.attributes;
  if (![bend,flutter,phase].every(a=>a?.count===position.count)) throw new Error('Missing plant wind inputs');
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

export function foliage(root,controls) {
  const instances = [], scales = new Map(), depths = new Map();
  root.updateMatrixWorld(true);
  let height = 0, radius = 0;
  root.traverse(node=>{
    if (!node.isMesh) return;
    const geometry = node.geometry;
    if (!scales.has(geometry)) {
      weights(geometry);
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
      height = Math.max(height,geometry.boundingBox.max.y);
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
    if (!(scale>0)) throw new Error('Invalid plant scale');
    geometry.boundingSphere.radius += margin/scale;
  }
  const uniforms = {
    windFrame:{value:[0,0,0,0]},windGust:{value:[1,0,0,0]},
    windMaterial:{value:windMaterialFields(profile)},disturbance:{value:-1e8},
    radius:{value:Math.max(radius,1)},
  };
  function bind(material) {
    material.onBeforeCompile = shader=>{
      Object.assign(shader.uniforms,uniforms);
      shader.vertexShader = '#define LIT_WIND\n#define LIT_WIND_ATTRIBUTE\nuniform float disturbance, radius;\n'+
        windVertex+shader.vertexShader.replace('#include <begin_vertex>',displacement);
    };
    material.needsUpdate = true;
  }
  for (const node of instances) {
    const material = node.material;
    if (!depths.has(material)) {
      const depth = new MeshDepthMaterial({depthPacking:RGBADepthPacking,map:material.map,
        alphaMap:material.alphaMap,alphaTest:material.alphaTest,side:material.side});
      depths.set(material,depth);
      bind(material);
      bind(depth);
    }
    node.castShadow = node.receiveShadow = true;
    node.customDepthMaterial = depths.get(material);
  }
  return {
    sample(seconds,strength) {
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
