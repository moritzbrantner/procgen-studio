import assert from 'node:assert/strict';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
const {chromium}: typeof import('playwright-core')=await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const browser=await chromium.launch({args:['--enable-unsafe-swiftshader']});
const page=await browser.newPage({viewport:{width:1360,height:840}});
const errors: string[] = [];
page.on('pageerror',error=>errors.push(error.message));
page.setDefaultTimeout(15000);
const button = (name: string) =>page.getByRole('button',{name,exact:true});
const view=page.locator('#stage canvas');
const clock=page.getByLabel('Time in seconds');
const output=page.locator('.motion > output');
async function seek(t: number) {
  await clock.fill(String(t));
  await clock.press('Enter');
}
async function shot(name: string) {
  if(process.env.FAMILY_SCREENSHOTS) await page.screenshot({path:join(process.env.FAMILY_SCREENSHOTS,name+'.png')});
}
try {
  await page.goto(pathToFileURL(resolve(process.argv[2]!)).href);
  await button('Gear drive').click();
  const select=page.getByLabel('Gear teeth');
  for(const [pair,ratio] of [['16 → 24','-0.667'],['10 → 16','-0.625'],['24 → 32','-0.750']] as const){
    await select.selectOption(pair);
    await page.getByText('Ready · Gear drive · '+pair,{exact:true}).waitFor();
    assert.ok((await output.innerText()).includes(ratio+'×'));
    await button('Restart').click();
    const rest=await view.screenshot();
    await shot('rest-'+pair);
    await seek(.76);
    const turning=await view.screenshot();
    assert.notEqual(Buffer.compare(rest,turning),0);
    await shot('turn-'+pair);
    await seek(1.2);
    await seek(.76);
    assert.equal(Buffer.compare(turning,await view.screenshot()),0);
    await button('End').click();
    assert.equal(Buffer.compare(rest,await view.screenshot()),0);
  }
  await button('Hinged door').click();
  await page.getByText('Ready · Hinged door · lod0').waitFor();
  await shot('rest-door');
  const closed=await view.screenshot();
  await seek(2);
  assert.match(await output.innerText(),/96.0°/);
  const open=await view.screenshot();
  assert.notEqual(Buffer.compare(closed,open),0);
  await shot('turn-door');
  await page.getByLabel('Mirror hinge').check();
  assert.notEqual(Buffer.compare(open,await view.screenshot()),0);
  await shot('mirror-door');
  await page.getByLabel('Mirror hinge').uncheck();
  await button('End').click();
  assert.equal(Buffer.compare(closed,await view.screenshot()),0);
  await button('Play').click();
  await button('Door').click();
  await page.getByText('Profile applied',{exact:false}).waitFor();
  assert.equal(await clock.count(),0);
  assert.ok(await page.getByLabel('Collision').isVisible());
  assert.deepEqual(errors,[]);
  console.log('Verified ratios, seeks, identical loop endpoints, mirrored hinge and return to stock collision controls');
} finally { await browser.close(); }
