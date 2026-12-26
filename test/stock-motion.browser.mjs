import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.setDefaultTimeout(15000);
const button = name => page.getByRole('button',{name,exact:true});
const shot = async name => {
  if (process.env.FAMILY_SCREENSHOTS) await page.screenshot({path:join(process.env.FAMILY_SCREENSHOTS,name+'.png')});
};
try {
  await page.goto(pathToFileURL(resolve(process.argv[2])).href);
  page.on('console',message => { if (message.type()==='error') errors.push(message.text()); });
  for (const [name,count] of [['Canal watch',3],['Locksmith',3],['Alder bank',3],['Reed margin',2]]) {
    await button(name).click();
    for (let i=0;i<count;i++) {
      if (i) await page.getByLabel('Detail level').selectOption('lod'+i);
      await page.getByText('Ready · '+name+' · lod'+i).waitFor();
      const slider = page.getByLabel('Playback position');
      if (name==='Canal watch'||name==='Locksmith') {
        for (const clip of ['Idle_Loop','Walk_Loop','Sword_Idle']) {
          await page.getByLabel('Animation clip').selectOption(clip);
          await slider.fill('285');
        }
        if (!i) await shot(name+' shaded');
        await page.getByLabel('Hurt guides',{exact:false}).check();
        if (name==='Canal watch') await page.getByLabel('Hit guides',{exact:false}).check();
      } else {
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
  await button('Boiler').click();
  await page.getByText('Profile applied',{exact:false}).waitFor();
  assert.deepEqual(errors,[]);
  console.log('Verified motion on all levels, guides, clip selection and materials');
} catch (error) {
  console.error(errors,await page.locator('#problem').innerText());
  throw error;
} finally {
  await browser.close();
}
