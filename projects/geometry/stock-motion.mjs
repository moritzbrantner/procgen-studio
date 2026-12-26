import * as THREE from 'three';

// Match the local-space displacement of the Blender growth group in glTF Y-up.
function foliage(root) {
  const time = { value:0 }, wind = { value:.65 };
  root.traverse(node => {
    if (!node.isMesh) return;
    if (!['_bend','_flutter','_gust_phase'].every(key => node.geometry.hasAttribute(key)))
      throw new Error('Missing plant wind inputs');
    node.material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms,{gustTime:time,gustStrength:wind});
      shader.vertexShader = `
        attribute float _bend, _flutter, _gust_phase;
        uniform float gustTime, gustStrength;
      `+shader.vertexShader.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        float phase = _gust_phase*6.28318530718;
        float gust = sin(gustTime*1.73+phase)+.32*sin(gustTime*3.71+phase);
        float flutter = sin(gustTime*8.3+phase)*_flutter;
        transformed.xz += vec2(1.,-.31)*(_bend*.19*gust+.025*flutter)*gustStrength;
      `);
    };
    node.material.needsUpdate = true;
  });
  return {time,wind};
}

function contacts(root,aside,render) {
  const groups = new Map();
  root.traverse(node => {
    const {role,shape,radius} = node.userData;
    if (!role) return;
    const geometry = shape==='sphere' ? new THREE.SphereGeometry(radius,12,8) : new THREE.BoxGeometry(2,2,2);
    const guide = new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({
      color:role==='hit'?0xff8a49:0xff9ec5,wireframe:true,depthTest:false,transparent:true,opacity:.65,
    }));
    guide.visible = false;
    guide.renderOrder = 5;
    if (!groups.has(role)) groups.set(role,[]);
    groups.get(role).push({node,guide});
  });
  for (const [role,items] of groups) {
    for (const {node,guide} of items) node.add(guide);
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.onchange = () => {
      for (const {guide} of items) guide.visible = input.checked;
      render();
    };
    label.append(input,' '+(role==='hit'?'Hit':'Hurt')+' guides ('+items.length+')');
    aside.append(label);
  }
}

export function motionPanel(aside,part,root,animations,render) {
  const heading = document.createElement('h2');
  const info = document.createElement('p');
  const play = document.createElement('button');
  const slider = document.createElement('input');
  slider.type = 'range'; slider.min = '0'; slider.max = '1000'; slider.value = '0';
  slider.setAttribute('aria-label','Playback position');
  play.textContent = 'Play';
  aside.replaceChildren(heading,info);
  let sample, duration, request, mixer;
  const setTime = t => { sample(t); render(); };
  if (part.kind==='resident') {
    heading.textContent = 'Animation';
    info.textContent = '65 joints · Switch garment detail above the preview. Guides follow the animated joints.';
    const select = document.createElement('select');
    select.setAttribute('aria-label','Animation clip');
    select.append(...animations.map(a => new Option(a.name,a.name)));
    aside.append(select);
    mixer = new THREE.AnimationMixer(root);
    select.onchange = () => {
      mixer.stopAllAction();
      const clip = animations[select.selectedIndex];
      duration = clip.duration;
      mixer.clipAction(clip).reset().play();
      slider.value = '0';
      mixer.setTime(0);
      render();
    };
    sample = t => mixer.setTime(t);
    select.onchange();
  } else {
    heading.textContent = 'Shoreline';
    const {time,wind} = foliage(root);
    info.textContent = 'Shared plant meshes · Adjust gust strength and scrub time to inspect branch and leaf motion.';
    const amount = document.createElement('input');
    const label = document.createElement('label');
    amount.type = 'range'; amount.min='0'; amount.max='100'; amount.value='65';
    label.append('Wind strength',amount);
    aside.append(label);
    amount.oninput = () => { wind.value=Number(amount.value)/100; render(); };
    duration = 10;
    sample = t => time.value=t;
  }
  aside.append(play,slider);
  if (mixer) contacts(root,aside,render);
  let last;
  function tick(now) {
    const t = (Number(slider.value)/1000*duration+(now-last)/1000)%duration;
    last = now;
    slider.value = String(1000*t/duration);
    setTime(t);
    request = requestAnimationFrame(tick);
  }
  function stop() {
    cancelAnimationFrame(request);
    request = undefined;
    play.textContent = 'Play';
  }
  play.onclick = () => {
    if (request!==undefined) return stop();
    play.textContent = 'Pause';
    last = performance.now();
    request = requestAnimationFrame(tick);
  };
  slider.oninput = () => { stop(); setTime(Number(slider.value)/1000*duration); };
  setTime(0);
  return () => { stop(); mixer?.stopAllAction(); mixer?.uncacheRoot(root); };
}
