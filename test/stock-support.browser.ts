import assert from 'node:assert/strict';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import type {Mesh,Object3D} from 'three';
import type {Devtools} from './devtools.ts';
const { chromium }: typeof import('playwright-core') = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const browser = await chromium.launch({args:['--enable-unsafe-swiftshader']});
const page = await browser.newPage({viewport:{width:1460,height:950}});
page.setDefaultTimeout(10000);
/** The scene three.js announces, for this test to read the figure's face and bones. */
declare const window: Window & {__THREE_DEVTOOLS__:Devtools; scene:Object3D};
const errors: string[] = [];
page.on('pageerror',error=>errors.push(error.message));
const button = (name: string) =>page.getByRole('button',{name,exact:true});
const clip = page.getByLabel('Animation clip');
const time = page.getByLabel('Time in seconds');
async function shot(name: string){
  if (process.env.FAMILY_SCREENSHOTS) {
    await page.screenshot({path:join(process.env.FAMILY_SCREENSHOTS,name+'.png')});
  }
}
try {
  await page.addInitScript(()=>{
    window.__THREE_DEVTOOLS__=new EventTarget() as unknown as Devtools;
    window.__THREE_DEVTOOLS__.addEventListener('observe',({detail})=>{
      if (detail.isScene) window.scene ??= detail;
    });
  });
  const facialPose=()=>page.evaluate(()=>{
    const channels: Record<string,number>={};
    window.scene.traverse((n: Object3D & Partial<Pick<Mesh,'morphTargetDictionary'|'morphTargetInfluences'>>)=>{
      for(const [key,index] of Object.entries(n.morphTargetDictionary??{})) {
        channels[key]=n.morphTargetInfluences![index]!;
      }
    });
    const bone=(name: string)=>window.scene.getObjectByName(name)!.quaternion.toArray();
    return {channels,head:bone('Head'),chest:bone('spine_03'),finger:bone('index_02_l')};
  });
  await page.goto(pathToFileURL(resolve(process.argv[2]!)).href);
  for (const actor of ['Canal watch','Locksmith']) {
    await button(actor).click();
    await page.getByText('Ready · '+actor+' · lod0').waitFor();
    const gestures=page.getByLabel('Small movements');
    await clip.selectOption('Idle_Loop');
    await time.fill('.81');
    await time.press('Enter');
    const beforeLook=await facialPose();
    assert.deepEqual(beforeLook.channels,{Blink:0,BrowRaise:0});
    await gestures.check();
    await page.getByLabel('Alternate sides').check();
    const glance=await facialPose();
    assert.equal(glance.channels.Blink,1);
    for(const key of ['head','chest','finger'] as const) assert.notDeepEqual(glance[key],beforeLook[key]);
    await page.getByLabel('Gaze angle').fill('180');
    assert.deepEqual((await facialPose()).head,beforeLook.head);
    await page.getByLabel('Gaze angle').fill('28');
    assert.deepEqual(await facialPose(),glance);
    await gestures.uncheck();
    assert.deepEqual(await facialPose(),beforeLook);
    await clip.selectOption('Walk_Loop');
    assert.equal(await page.locator('.sole').count(),6);
    await page.getByLabel(/Moving ground/).check();
    const jump = page.getByRole('button',{name:/Peak drift/});
    console.log(actor,await jump.textContent());
    await jump.click();
    assert.ok(Number(await time.inputValue())>0);
    await page.locator('.sole button').first().click();
    assert.equal(await time.inputValue(),'0.1');
    await shot(actor==='Canal watch'?'contact':'worker');
    const before = await page.locator('.support').innerText();
    await page.getByLabel('Detail level').selectOption('lod2');
    await page.getByText('Ready · '+actor+' · lod2').waitFor();
    assert.deepEqual((await facialPose()).channels,{});
    assert.equal(await page.locator('.support').innerText(),before);
    assert.equal(await time.inputValue(),'0.1');
    await clip.selectOption('Idle_Loop');
    await page.getByText('Support unknown').waitFor();
    assert.equal(await jump.count(),0);
    if(actor==='Canal watch'){
      await clip.selectOption('Sword_Idle');
      const overlay = page.getByLabel('Overlay on walk');
      await overlay.check();
      await button('End').click();
      await shot('walk-guard');
      await clip.selectOption('Guard_Enter');
      assert.equal(await overlay.isVisible(),false);
      await button('Guard pose · 0.300 s').click();
      assert.ok(Math.abs(Number(await time.inputValue())-.3)<.00001);
      await shot('guard');
      await clip.selectOption('Sword_Regular_A');
      await button('Blade contact · 0.400 s').click();
      assert.equal(await time.inputValue(),'0.4');
      await shot('strike');
    }else{
      await clip.selectOption('Hammer_Set_Down');
      await button('Place tool · 0.700 s').click();
      await shot('hammer');
      const use = page.getByLabel('Use furniture');
      const ownership = page.locator('.station output');
      const check = async (text: string)=>page.locator('.station output').filter({hasText:text}).waitFor();
      await use.check();
      await check('Table owns tool · 0.0 cm');
      await gestures.check();
      await page.getByLabel('Moving surface').check();
      await page.getByLabel('Detail level').selectOption('lod0');
      await page.getByText('Ready · Locksmith · lod0').waitFor();
      await check('Table owns tool · 0.0 cm');
      await button('End').click();
      assert.match(await ownership.innerText(),/Hand owns tool/);
      await page.getByLabel('Cancel pickup').check();
      await check('Table owns tool');
      await page.getByLabel('Block approach').check();
      await check('blocked approach');
      await use.uncheck();
      await use.check();
      await check('Table owns tool');
      await shot('transfer');
      await clip.selectOption('Sit_Chair_Enter');
      await button('Seat contact · 0.680 s').click();
      assert.equal(await time.inputValue(),'0.68');
      await shot('seat');
      await use.check();
      await check('Seated');
      await page.getByLabel('Furniture offset in cm').press('End');
      await check('out of reach');
      const seek = async (t: number)=>{await time.fill(String(t)); await time.press('Enter');};
      await page.getByLabel('Walk in, sit and leave').check();
      await seek(3);
      await check('out of reach');
      await page.getByLabel('Furniture offset in cm').press('Home');
      await page.getByLabel('Furniture offset in cm').fill('0');
      await check('Seated');
      await shot('sitting');
      await seek(.26);
      await check('Approaching chair');
      await shot('approach');
      await seek(1.1);
      await check('Turning');
      await shot('turning');
      await page.getByLabel('Interrupt before sitting').check();
      await seek(3);
      await check('Interrupted');
      await page.getByLabel('Interrupt before sitting').uncheck();
      await page.getByLabel('Block exit').check();
      await seek(6.45);
      await check('Exit blocked');
      await page.getByLabel('Detail level').selectOption('lod1');
      await page.getByText('Ready · Locksmith · lod1').waitFor();
      await check('Exit blocked');
      await page.getByLabel('Block exit').uncheck();
      await check('Walking away');
      await shot('leaving');
      await page.getByLabel('Walk in, sit and leave').uncheck();
      await check('Aligning');
      await clip.selectOption('Door_Push');
      await seek(.3);
      await use.check();
      await check('Holding · 0.0 cm');
      await shot('handle');
      await page.getByLabel('Mirror door').check();
      await check('Holding · 0.0 cm');
      await shot('mirrored');
      await page.getByLabel('Block approach').check();
      await check('blocked approach');
      await clip.selectOption('Idle_Loop');
      assert.equal(await use.isVisible(),false);
    }
  }
  assert.deepEqual(errors,[]);
} finally { await browser.close(); }
