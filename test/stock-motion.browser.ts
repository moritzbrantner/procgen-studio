import assert from 'node:assert/strict';
import type {Object3D} from 'three';
import type {Devtools} from './devtools.ts';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const { chromium }: typeof import('playwright-core') = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ hasTouch:true, viewport: { width: 1440, height: 900 } });
/** What this test puts on the page to look into the stage and to step its playback. */
declare const window: Window & {
  __THREE_DEVTOOLS__: Devtools; stageScene: Object3D; windUniforms: Record<string,number[]>; windPasses: Set<string>;
  testFrames: () => {reset(): void; advance(ms: number): void; restore(): void}; resumeDecode?: (value?: unknown) => void;
};
const errors: string[] = [];
page.on('pageerror', e => errors.push(e.message));
page.setDefaultTimeout(15000);
const button = (name: string) => page.getByRole('button',{name,exact:true});
const shot = async (name: string) => {
  if (process.env.FAMILY_SCREENSHOTS) await page.screenshot({path:join(process.env.FAMILY_SCREENSHOTS,name+'.png')});
};
async function checkPlayback() {
  // Use exact frame partitions in the real player, including the browser's range rounding.
  const values = await page.evaluate(() => {
    const slider = document.querySelector<HTMLInputElement>('[aria-label="Playback position"]')!;
    const clip = document.querySelector<HTMLSelectElement>('[aria-label="Animation clip"]')!;
    const play = [...document.querySelectorAll('button')].find(button=>button.textContent==='Play')!;
    const hand = window.stageScene.getObjectByName('hand_r')!;
    const point = () => hand.matrixWorld.elements.slice(12,15);
    const frames = window.testFrames();
    try {
      return ['Idle_Loop','Walk_Loop','Sword_Idle'].map(name => {
        const trials = [30,60,120,144].map(hz => {
          clip.value = name;
          clip.dispatchEvent(new Event('change'));
          frames.reset();
          play.click();
          for (let i=1; i<=hz/2; i++) {
            frames.advance(i*1000/hz);
          }
          const trial = {ticks:Number(slider.value),point:point()};
          play.click();
          return trial;
        });
        // The direct slider position for each nominal half second is exact to a tick.
        slider.value = ({Idle_Loop:200,Walk_Loop:375,Sword_Idle:300} as Record<string,unknown>)[name] as string;
        slider.dispatchEvent(new Event('input'));
        return {trials,reference:point()};
      });
    } finally {
      frames.restore();
    }
  });
  assert.deepEqual(values.map(row => row.trials.map(t => t.ticks)), [200,375,300].map(ticks => Array(4).fill(ticks)));
  for (const {trials,reference} of values) {
    for (const {point} of trials) {
      assert.ok(Math.hypot(...point.map((x: number,i: number)=>x-reference[i]!)) < .0001,'Right hand missed by at least 0.1 mm');
    }
  }
}
const time = page.getByLabel('Time in seconds');
const detail = page.getByLabel('Detail level');
const position = page.getByLabel('Playback position');
async function enterTime(value: string,key='Enter') {
  await time.fill(value);
  await time.press(key);
}

async function checkPose() {
  // Read the canvas synchronously while its drawing buffer still contains each render.
  const result = await page.evaluate(() => {
    const play = document.querySelector<HTMLElement>('.motion .play')!;
    const seconds = document.querySelector<HTMLInputElement>('.time input')!;
    const canvas = document.querySelector<HTMLCanvasElement>('#stage canvas')!;
    const frames = window.testFrames();
    try {
      document.querySelector<HTMLElement>('.motion .restart')!.click();
      const start = canvas.toDataURL();
      play.click();
      for (const ms of [3,20,45,230,499,500]) frames.advance(ms);
      const played = canvas.toDataURL();
      play.click();
      seconds.focus();
      seconds.value = '0.5';
      seconds.blur();
      const direct = canvas.toDataURL();
      play.click();
      frames.advance(2500); // 2 s into a resumed 2.5 s idle cycle
      const wrapped = canvas.toDataURL();
      play.click();
      return { changed:start!==played, matched:played===direct, wrapped:start===wrapped };
    } finally {
      frames.restore();
    }
  });
  assert.deepEqual(result,{changed:true,matched:true,wrapped:true});
}

async function checkInspection() {
  await page.getByLabel('Animation clip').selectOption('Idle_Loop');
  await enterTime('0.123456789');
  assert.equal(await position.inputValue(),'49');
  for (const [draft,key] of [['','Enter'],['-1','Enter'],['3','Enter'],['0.5','Escape']] as const) {
    await enterTime(draft,key);
    assert.equal(await time.inputValue(),'0.123456789');
  }
  await button('Step forward').press('Enter');
  assert.ok(Math.abs(Number(await time.inputValue())-.123456789-1/60)<1e-10);
  await button('Step backward').press('Space');
  assert.ok(Math.abs(Number(await time.inputValue())-.123456789)<1e-10);
  await position.tap({position:{x:50,y:12}});
  const touched = Number(await position.inputValue());
  assert.ok(touched>0 && touched<1000);
  assert.equal(Number(await time.inputValue()),touched/1000*2.5);
  await button('End').click();
  assert.equal(await time.inputValue(),'2.5');
  assert.equal(await position.inputValue(),'1000');
  await button('Restart').click();
  assert.equal(await time.inputValue(),'0');
  await page.getByLabel('Playback speed').selectOption('2');
  await page.getByLabel('Reverse').check();
  await button('Play').click();
  await page.waitForFunction(()=>Number(document.querySelector<HTMLInputElement>('[aria-label="Time in seconds"]')!.value)>0);
  await page.evaluate(() => {
    Object.defineProperty(document,'hidden',{configurable:true,value:true});
    document.dispatchEvent(new Event('visibilitychange'));
    delete (document as {hidden?:boolean}).hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  assert.ok(await button('Play').isVisible());
  await page.getByLabel('Reverse').uncheck();
  await page.getByLabel('Playback speed').selectOption('1');
}

async function checkSwap() {
  const name = 'Canal watch';
  const ready = (index: number) => page.getByText('Ready · '+name+' · lod'+index).waitFor();
  const clip = page.getByLabel('Animation clip');
  const hit = page.getByLabel('Hit guides',{exact:false});
  await clip.selectOption('Walk_Loop');
  await position.fill('375');
  await hit.check();
  const paused = await time.inputValue();
  for (const i of [2,1]) {
    await detail.selectOption('lod'+i);
    await ready(i);
    assert.equal(await clip.inputValue(),'Walk_Loop');
    assert.equal(await time.inputValue(),paused);
    assert.ok(await hit.isChecked());
  }
  // Reject a bad level while preserving the previous, still-operable panel and scene.
  await page.evaluate(() => {
    const decode = Uint8Array.fromBase64;
    Uint8Array.fromBase64 = () => {
      Uint8Array.fromBase64 = decode;
      throw new Error('Rejected detail data');
    };
  });
  await detail.selectOption('lod2');
  await page.getByText('Rejected detail data').waitFor();
  assert.equal(await detail.inputValue(),'lod1');
  await button('Step forward').click();
  assert.ok(Number(await time.inputValue())>Number(paused));

  // Hold one texture decode until a newer selection has already won.
  await page.evaluate(() => {
    const decode = window.createImageBitmap;
    window.createImageBitmap = async (...args: any[]) => {
      window.createImageBitmap = decode;
      const image = await decode(...args as Parameters<typeof decode>);
      await new Promise(resolve => window.resumeDecode = resolve);
      return image;
    };
  });
  await button('Play').click();
  await detail.selectOption('lod2');
  await page.waitForFunction(()=>!!window.resumeDecode);
  await detail.selectOption('lod0');
  await ready(0);
  await page.evaluate(() => {
    window.resumeDecode!();
    return new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
  });
  assert.equal(await detail.inputValue(),'lod0');
  assert.ok(await page.getByText('Ready · Canal watch · lod0').isVisible());
  assert.equal(await clip.inputValue(),'Walk_Loop');
  assert.ok(await hit.isChecked());
  await button('Pause').click();
}

async function checkWind(level: number) {
  const samples = await page.evaluate(() => {
    const play = document.querySelector<HTMLElement>('.motion .play')!;
    const wind = document.querySelector<HTMLInputElement>('.wind input')!;
    const frames = window.testFrames();
    try {
      return [0,65,100].map(value => {
        document.querySelector<HTMLElement>('.motion .restart')!.click();
        wind.value = value as unknown as string;
        wind.dispatchEvent(new Event('input'));
        play.click();
        const results = [9999,10000,10001,19999,20000,20001].map(ms => {
          frames.advance(ms);
          return [window.windUniforms.windGust![2],window.windUniforms.windFrame![2]] as [seconds:number,strength:number];
        });
        play.click();
        frames.reset();
        return results;
      });
    } finally {
      frames.restore();
    }
  });
  for (const [i,row] of samples.entries()) {
    for (const [j,[seconds,strength]] of row.entries()) {
      assert.ok(Math.abs(seconds-[9.999,10,10.001,19.999,20,20.001][j]!)<1e-5);
      assert.equal(strength,[0,.65,1][i]);
    }
  }
  const view = page.locator('#stage canvas');
  const strength = page.getByLabel('Wind strength');
  const direction = page.getByLabel('Wind direction');
  await strength.fill('0');
  await enterTime('2');
  const calm = await view.screenshot();
  await enterTime(String(3+level*4));
  assert.equal(Buffer.compare(calm,await view.screenshot()),0);
  await strength.fill('100');
  await direction.fill('0');
  const east = await view.screenshot();
  await direction.fill('180');
  assert.notEqual(Buffer.compare(east,await view.screenshot()),0);
  await direction.fill('0');
  await enterTime(String(3.3+level*4));
  const steady = await view.screenshot();
  await enterTime(String(3+level*4));
  await button('Disturb plants').click();
  assert.notEqual(Buffer.compare(steady,await view.screenshot()),0);
  await enterTime(String(3+level*4));
  assert.equal(Buffer.compare(east,await view.screenshot()),0);
  const stats = await page.evaluate(()=>{
    let count=0, pinned=0, fields=0, invalid=0;
    const rotations = new Set();
    window.stageScene.traverse((node: any)=>{
      const g = node.geometry;
      if (!g?.attributes._bend) return;
      count++;
      rotations.add(node.parent.rotation.y+node.rotation.y);
      if (!node.castShadow || !node.receiveShadow || !node.customDepthMaterial) invalid++;
      if (node.customDepthMaterial?.onBeforeCompile.toString()!==node.material.onBeforeCompile.toString()) invalid++;
      const {position,_wind:w} = g.attributes;
      if (!w?.normalized || w.itemSize!==4 || w.count!==position.count) invalid++;
      const sphere = g.boundingSphere;
      g.boundingSphere = null;
      g.computeBoundingSphere();
      const restRadius = g.boundingSphere.radius;
      g.boundingSphere = sphere;
      if (sphere.radius<=restRadius+.01) invalid++;
      for(let i=0;i<position.count;i++){
        if(position.getY(i)<=0){
          pinned++;
          if(w.getX(i)!==0 || w.getY(i)!==0) invalid++;
        } else if (w.getX(i)>0) fields++;
      }
    });
    return {count,pinned,fields,invalid,rotations:rotations.size};
  });
  assert.deepEqual(await page.evaluate(()=>[...window.windPasses].sort()),['depth','shaded']);
  assert.equal(stats.invalid,0);
  assert.ok(stats.count>1 && stats.rotations>1 && stats.pinned>0 && stats.fields>0,JSON.stringify(stats));
  console.log('Wind',stats);
  await enterTime(String(5+level*4));
  const settled = await view.screenshot();
  await button('Disturb plants').click();
  await enterTime(String(5+level*4));
  assert.equal(Buffer.compare(settled,await view.screenshot()),0);
  await enterTime('12.125');
  await position.fill('1000');
  assert.equal(await time.inputValue(),'20');
  await position.fill('750');
  assert.equal(await time.inputValue(),'17.5');
}
try {
  // Observe the uniforms received by the real shader, independently of the scrub display.
  await page.addInitScript(() => {
    // Three.js exposes the live scene to devtools without a production test hook.
    window.__THREE_DEVTOOLS__ = new EventTarget() as unknown as Devtools;
    window.__THREE_DEVTOOLS__.addEventListener('observe',({detail}) => {
      if (detail.isScene) window.stageScene ??= detail;
    });
    window.testFrames = () => {
      const frame = window.requestAnimationFrame, cancel = window.cancelAnimationFrame;
      let callback: FrameRequestCallback|undefined, now = 0;
      window.requestAnimationFrame = fn => {
        if (callback) throw new Error('Second playback callback');
        callback = fn;
        return 0;
      };
      window.cancelAnimationFrame = () => { callback = undefined; };
      Object.defineProperty(performance,'now',{configurable:true,value:()=>now});
      return {
        reset() { now = 0; },
        advance(ms: number) {
          now = ms;
          const fn = callback;
          callback = undefined;
          fn!(now);
        },
        restore() {
          delete (performance as {now?:unknown}).now;
          window.requestAnimationFrame = frame;
          window.cancelAnimationFrame = cancel;
        },
      };
    };
    const gl = WebGL2RenderingContext.prototype;
    const names = new WeakMap<WebGLUniformLocation,string>();
    const location = gl.getUniformLocation, write = gl.uniform4fv;
    window.windUniforms = {};
    window.windPasses = new Set();
    const source = gl.shaderSource;
    gl.shaderSource = function(shader,code) {
      if(code.includes('windDisplace(rest,origin')) {
        window.windPasses.add(code.includes('DEPTH_PACKING') || code.includes('SHADER_TYPE MeshDepthMaterial')?'depth':'shaded');
      }
      source.call(this,shader,code);
    };
    gl.getUniformLocation = function(program,name) {
      const result = location.call(this,program,name);
      if (result && (name==='windGust'||name==='windFrame')) names.set(result,name);
      return result;
    };
    gl.uniform4fv = function(target,value,...rest) {
      if (names.has(target!)) window.windUniforms[names.get(target!)!] = [...value];
      write.call(this,target,value,...rest);
    };
  });
  await page.goto(pathToFileURL(resolve(process.argv[2]!)).href);
  page.on('console',message => { if (message.type()==='error') errors.push(message.text()); });
  for (const [name,count] of [['Canal watch',3],['Locksmith',3],['Alder bank',3],['Reed margin',2]] as const) {
    await button(name).click();
    for (let i=0;i<count;i++) {
      if (i) await page.getByLabel('Detail level').selectOption('lod'+i);
      await page.getByText('Ready · '+name+' · lod'+i).waitFor();
      const slider = page.getByLabel('Playback position');
      if (name==='Canal watch'||name==='Locksmith') {
        if (!i) {
          // Limit software rasterization during the dense clock sweep. Restore the real
          // viewport before comparing rendered poses or inspecting controls.
          const small = await page.addStyleTag({content:'#stage{width:128px;max-height:128px;min-height:0}'});
          await page.waitForFunction(()=>document.querySelector<HTMLCanvasElement>('#stage canvas')!.width===128);
          await checkPlayback();
          await small.evaluate(style=>(style as Element).remove());
          await page.waitForFunction(()=>document.querySelector<HTMLCanvasElement>('#stage canvas')!.width>128);
          await page.getByLabel('Animation clip').selectOption('Idle_Loop');
          await checkPose();
        }
        if (!i && name==='Canal watch') {
          await checkInspection();
          await checkSwap();
        }
        for (const clip of ['Idle_Loop','Walk_Loop','Sword_Idle']) {
          await page.getByLabel('Animation clip').selectOption(clip);
          await slider.fill('285');
        }
        if (!i) await shot(name+' shaded');
        await page.getByLabel('Hurt guides',{exact:false}).check();
        if (name==='Canal watch') await page.getByLabel('Hit guides',{exact:false}).check();
      } else {
        if (i) assert.equal(await page.getByLabel('Wind strength').inputValue(),'94');
        await checkWind(i);
        await page.getByLabel('Wind strength').fill('94');
      }
      const view = page.locator('#stage canvas');
      await slider.fill('118');
      const first=await view.screenshot();
      await slider.fill('594');
      const next=await view.screenshot();
      assert.notEqual(Buffer.compare(first,next),0,'No motion '+name+' '+i);
      if (!i || i===count-1) await shot(name+' '+i);
    }
    await button('Play').click();
    await button('Pause').click();
  }
  await button('Play').click();
  await button('Boiler').click();
  await page.getByText('Profile applied',{exact:false}).waitFor();
  assert.equal(await time.count(),0);
  await button('Canal watch').click();
  await page.getByText('Ready · Canal watch · lod0').waitFor();
  assert.equal(await time.inputValue(),'0');
  assert.ok(await button('Play').isVisible());
  assert.deepEqual(errors,[]);
  console.log('Verified playback rates, rendered poses, wind uniforms, detail swaps, precise controls, guides and materials');
} catch (error) {
  console.error(errors,await page.locator('#problem').innerText());
  throw error;
} finally {
  await browser.close();
}
