import {PerspectiveCamera, Vector3, type Object3D} from 'three';
import assert from 'node:assert/strict';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import type {Take} from '../projects/geometry/motion/trace.ts';
import type {Devtools} from './devtools.ts';
const { chromium }: typeof import('playwright-core') = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const browser = await chromium.launch({args:['--enable-unsafe-swiftshader']});
const page = await browser.newPage({viewport:{width:1500,height:940}});
page.setDefaultTimeout(15000);
/** What this test puts on the page: both render passes of the last frame, and a clock it can set. */
type Pass = {eye:number[]; hands:number[][]};
declare const window: Window & {__THREE_DEVTOOLS__:Devtools; passes:[Pass,Pass]; now:number};
const errors: string[] = [];
page.on('pageerror',error=>errors.push(error.message));
const button = (name: string) =>page.getByRole('button',{name,exact:true});
const field = (name: string) =>page.getByLabel(name,{exact:true});
const shot = async (name: string) =>{
  if (process.env.FAMILY_SCREENSHOTS) await page.screenshot({path:join(process.env.FAMILY_SCREENSHOTS,name+'.png')});
};
async function save() {
  const download = page.waitForEvent('download');
  await button('Save take').click();
  return Bun.file(await (await download).path()).json();
}
async function load(data: unknown) {
  await page.locator('.take-file').setInputFiles({
    name:'input.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data)),
  });
}
async function enter(name: string,value: number) {
  await field(name).fill(String(value));
  await field(name).press('Enter');
}
async function level(name: string) {
  await field('Detail level').selectOption(name);
  await page.getByText('Ready · Canal watch · '+name).waitFor();
}
try {
  // Observe both real render passes independently of the timeline and measurement cache.
  await page.addInitScript(()=>{
    window.passes = [] as unknown as typeof window.passes;
    window.__THREE_DEVTOOLS__ = new EventTarget() as unknown as Devtools;
    window.__THREE_DEVTOOLS__.addEventListener('observe',({detail})=>{
      if (!detail.isWebGLRenderer) return;
      const render = detail.render;
      detail.render = function(scene: Object3D,camera: Object3D) {
        const result = render.call(this,scene,camera);
        if (!this.getScissorTest()) return result;
        const hands: number[][] = [];
        scene.traverseVisible(node=>{
          if (node.name==='hand_r') hands.push(node.matrixWorld.elements.slice());
        });
        window.passes.push({eye:camera.matrixWorld.elements.slice(),hands});
        if (window.passes.length>2) window.passes.shift();
        return result;
      };
    });
  });
  await page.goto(pathToFileURL(resolve(process.argv[2]!)).href);
  await button('Canal watch').click();
  await page.getByText('Ready · Canal watch · lod0').waitFor();
  await field('Animation clip').selectOption('Walk_Loop');
  await field('Playback position').fill('375');
  await shot('raw');
  assert.ok(await button('Live motion').isVisible(),'Missing live motion mode');
  await button('Live motion').click();
  await shot('live');
  const saved = await save();
  const [cut,fade] = saved.measurements;
  assert.equal(saved.role.fit,'female');
  assert.equal(saved.sampleHz,60);
  assert.equal(cut.worst,75);
  assert.ok(cut.guardStep>1 && fade.guardStep<.3);
  assert.deepEqual(saved.fades,[0,.2]);
  assert.deepEqual([cut.guardBlendSeconds,fade.guardBlendSeconds],saved.fades);
  assert.ok(fade.guardPeak<.2 && fade.guardPeak>=fade.guardStep);
  assert.notDeepEqual(cut.path[79],fade.path[79]);
  assert.deepEqual(cut.path[100],fade.path[100]);
  console.log('Blade steps (m)',cut.guardStep,fade.guardStep,cut.peak,fade.peak,fade.worst);
  if (process.env.FAMILY_SCREENSHOTS) await Bun.write(join(process.env.FAMILY_SCREENSHOTS,'guard.json'),JSON.stringify(saved));
  const seconds = field('Take seconds');
  const at = await seconds.inputValue();
  await button('Next take frame').click();
  assert.ok(Math.abs(Number(await seconds.inputValue())-80/60)<1e-6);
  await button('Previous take frame').click();
  assert.equal(await seconds.inputValue(),at);
  const position = await page.locator('#stats').textContent();
  await level('lod2');
  assert.equal(await seconds.inputValue(),at);
  assert.equal(await page.locator('#stats').textContent(),position);
  assert.deepEqual((await save()).measurements,saved.measurements);
  await level('lod0');
  await page.locator('#stage canvas').press('ArrowLeft');
  const passes = await page.evaluate(()=>window.passes);
  assert.equal(passes[0].hands.length,1);
  assert.equal(passes[1].hands.length,1);
  assert.deepEqual(passes[0].eye,passes[1].eye);
  assert.notDeepEqual(passes[0].hands,passes[1].hands);
  await page.evaluate(()=>{
    window.now = 0;
    Object.defineProperty(performance,'now',{configurable:true,value:()=>window.now});
    document.querySelector<HTMLElement>('.hold')!.click();
    window.now = 35;
  });
  await level('lod1');
  const playing = await page.evaluate(()=>{
    document.querySelector<HTMLElement>('.hold')!.click();
    delete (performance as {now?:unknown}).now;
    return window.passes;
  });
  assert.equal(await seconds.inputValue(),'1.351667');
  assert.notDeepEqual(playing[0].hands,playing[1].hands);
  await level('lod0');
  assert.deepEqual(await page.evaluate(()=>window.passes),playing);
  await page.locator('.readings button').first().click();
  assert.equal(await seconds.inputValue(),'1.25');
  await field('Baseline').selectOption('fade');
  await enter('Fade (ms)',350);
  const changed = await save();
  assert.deepEqual(changed.fades,[.35,0]);
  assert.deepEqual(changed.take,saved.take);
  assert.deepEqual(changed.measurements[1],cut);
  await field('Show overlays').uncheck();
  assert.match(await page.locator('#stats').textContent() as string,/Target unavailable/);
  await shot('clean');
  await field('Show overlays').check();
  await field('Compare side by side').uncheck();
  assert.equal((await save()).measurements.length,1);
  await field('Tracked point').selectOption({label:'Socket · hand_r.weapon'});
  assert.match(await page.locator('#stats').textContent() as string,/m.s/);
  await field('Tracked point').selectOption('hand_r');
  await field('Tracked point').selectOption(saved.probe);
  await field('Compare side by side').check();
  await field('Baseline').selectOption('cut');
  await enter('Fade (ms)',200);
  const ground = field('Ground');
  assert.equal(await ground.locator('option').count(),8);
  await ground.selectOption({index:1});
  await page.waitForFunction(()=>document.querySelector('.help')!.textContent!.includes('Door approach'));
  await shot('door');
  const door = await save();
  assert.ok(Math.abs(door.take.origin.x+12.0305)<.001);
  assert.ok(Math.abs(door.take.origin.z+5.755)<.001);
  assert.ok(Math.abs(door.take.cues.at(-1).z+8.07)<.001);
  await enter('Take seconds',1.8);
  await shot('inside');
  await load(door);
  await page.waitForFunction(()=>document.querySelector<HTMLInputElement>('.stamp')!.value==='0');
  door.take.cues[1].x+=.5;
  await load(door);
  await page.getByText(/does not match the selected door path/).waitFor();
  await ground.selectOption({index:0});
  await shot('grid');
  const {camera} = await save();
  const box = (await page.locator('#stage canvas').boundingBox())!;
  const lens = new PerspectiveCamera(40,box.width/2/box.height,.01,10000);
  lens.position.fromArray(camera.eye);
  lens.lookAt(...camera.target as [number,number,number]);
  lens.updateMatrixWorld();
  const marker = new Vector3(.85,.018,.55).project(lens);
  const x = box.x+box.width*(1+marker.x)/4, y = box.y+box.height*(1-marker.y)/2;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x-60,y+30,{steps:3});
  await page.mouse.up();
  await button('Finish').click();
  const drag = await save();
  assert.equal(drag.take.cues[0].action,'walk');
  assert.notEqual(drag.take.cues[0].x,.85);
  await button('Reset').click();
  await enter('Target X (m)',-1);
  await enter('Target Z (m)',2);
  await enter('Speed (m/s)',1.5);
  await enter('Facing (°)',45);
  await button('Record').click();
  await button('Walk').click();
  await button('Guard').click();
  await button('Stop').click();
  await button('Finish').click();
  const custom: {take:Take; measurements:unknown[]} = await save();
  assert.deepEqual(custom.take.cues.map(c=>c.action),['walk','guard','stop']);
  assert.ok(custom.take.cues.every(c=>c.speed===1.5 && c.facing===45 && c.x===-1 && c.z===2));
  await button('Replay').click();
  await button('Resume').waitFor();
  assert.deepEqual((await save()).measurements,custom.measurements);
  await load({...saved,measurements:[]});
  await page.locator('.cues button').nth(3).waitFor();
  assert.deepEqual((await save()).measurements,saved.measurements);
  await button('Clip inspection').click();
  assert.equal(await field('Animation clip').inputValue(),'Walk_Loop');
  assert.equal(await field('Playback position').inputValue(),'375');
  await button('Locksmith').click();
  await page.getByText('Ready · Locksmith · lod0').waitFor();
  await button('Live motion').click();
  await load(custom);
  await page.waitForFunction(()=>document.querySelectorAll('.cues button').length===3);
  const other = await save();
  assert.equal(other.role.fit,'male');
  assert.deepEqual(other.take,custom.take);
  await field('Tracked point').selectOption('missing');
  assert.equal(await page.locator('#stats').textContent(),'Tracked point unavailable');
  await field('Tracked point').selectOption('hand_r');
  await ground.selectOption({index:6});
  await page.waitForFunction(()=>document.querySelector('.help')!.textContent!.includes('Door approach'));
  await shot('locksmith');
  const south = await save();
  assert.ok(south.take.origin.z<south.take.cues.at(-1).z);
  await load(custom);
  await page.getByText(/matching ground/).waitFor();
  assert.deepEqual(errors,[]);
  console.log('Live motion, steering, replay, transitions, LODs, probes and two districts passed');
} finally { await browser.close(); }
