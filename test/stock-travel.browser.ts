import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const {chromium}: typeof import('playwright-core')=await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const browser=await chromium.launch({args:['--enable-unsafe-swiftshader']});
const page=await browser.newPage({viewport:{width:1540,height:940}});
page.setDefaultTimeout(12000);
type Contacts = {support:string[]; releases:string[]};
const errors: string[] = [];
page.on('pageerror', e=>errors.push(e.message));
try {
 await page.goto(pathToFileURL(resolve(process.argv[2]!)).href);
 for (const name of ['Canal watch','Locksmith']) {
   await page.getByRole('button',{name,exact:true}).click();
   await page.getByRole('button',{name:'Live motion'}).click();
   await page.getByLabel('Fitted movement').check();
   await page.getByLabel('Baseline').selectOption('fade');
   for(const scene of ['Level','Slope','Steps','Ledge','Moving deck']){
      await page.getByLabel('Support',{exact:true}).selectOption(scene);
      await page.getByLabel('Take seconds').fill('0.56');
      await page.getByLabel('Take seconds').press('Enter');
      if (process.env.FAMILY_SCREENSHOTS) {
        await page.screenshot({path:join(process.env.FAMILY_SCREENSHOTS,name+'-'+scene+'.png')});
      }
      const download = page.waitForEvent('download');
      await page.getByRole('button',{name:'Save take'}).click();
      const result=await Bun.file(await (await download).path()).json();
      const {peak,guardStep,guardPeak,contacts}=result.measurements[1];
      assert.ok(peak && contacts.length>1);
      assert.ok(result.measurements[1].markedFrames>0);
      assert.ok(Number.isFinite(result.measurements[1].peakDrift));
      if (name==='Canal watch' && scene==='Level') {
        assert.ok(peak<result.measurements[0].peak);
        assert.ok(guardStep<result.measurements[0].guardStep);
      }
      if (scene==='Steps') {
        assert.ok(contacts.some((c: Contacts)=>c.releases.some(r=>r.includes('lost surface'))));
      }
      console.log(name,scene,peak,guardStep,guardPeak,contacts.length,contacts.flatMap((c: Contacts)=>c.support).length);
      if (process.env.FAMILY_SCREENSHOTS) {
        await Bun.write(join(process.env.FAMILY_SCREENSHOTS,name+'-'+scene+'.json'),JSON.stringify(result));
      }
   }
   await page.getByRole('button',{name:'Land',exact:true}).click();
   await page.getByRole('button',{name:'Finish',exact:true}).click();
   await page.locator('.cues button').filter({hasText:'land'}).waitFor();
 }
 assert.deepEqual(errors,[]);
}finally{await browser.close()}
