import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const { chromium }: typeof import('playwright-core') = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors: string[] = [];
page.on('pageerror', e => errors.push(e.message));
page.setDefaultTimeout(15000);
const button = (name: string) => page.getByRole('button',{name,exact:true});
const shot = async (name: string) => {
  if (process.env.FAMILY_SCREENSHOTS) await page.screenshot({path:join(process.env.FAMILY_SCREENSHOTS,name+'.png')});
};
try {
  await page.goto(pathToFileURL(resolve(process.argv[2]!)).href);
  for (const id of ['Townhouse Inside','Emporium Inside']) {
    await button(id).click();
    await page.getByText('Profile applied',{exact:false}).waitFor();
    await page.getByLabel('Storey section').selectOption('0');
    await shot(id+' ground');
    await button('Close doors').click();
    assert.equal(await button('Enter').isDisabled(),true);
    await button('Open doors').click();
    const first = id.startsWith('Townhouse');
    await button(first ? 'Close shutters' : 'Open shutters').click();
    await button(first ? 'Open shutters' : 'Close shutters').click();
    if (first) {
      await page.getByLabel('Storey section').selectOption('-3');
      await shot('cellar');
    }
    await button('Enter').click();
    for (let i=0;i<4;i++) await button('Next stop').click();
    await shot(id+' passage');
    await button('Fit').click();
  }
  assert.deepEqual(errors,[]);
  console.log('Verified both houses, doors, shutters, cellar and interior views');
} catch (error) {
  console.error(errors,await page.locator('#problem').innerText());
  throw error;
} finally {
  await browser.close();
}
