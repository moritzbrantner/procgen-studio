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
  for (const seed of [71,92]) {
    await button('Seed '+seed).click();
    await page.getByText('District loaded · Seed '+seed).waitFor();
    await shot('Canal '+seed);
    await button('Cross bridge').click();
    await shot('Crossing '+seed);
    await page.getByLabel('Walk route').check();
    await page.getByLabel('Collision').check();
    await page.getByRole('button',{name:/North .*townhouse/}).first().click();
    await button('Next stop').click();
    await page.getByLabel('UV density').check();
    await button('Fit').click();
    await button('Townhouse Inside').click();
    await page.getByText('Profile applied',{exact:false}).waitFor();
    await page.getByLabel('UV density').check();
    await button('Close doors').click();
    await button('Open doors').click();
    await page.getByLabel('UV density').uncheck();
  }
  assert.deepEqual(errors,[]);
  console.log('Verified both districts, bridge, route, contacts and return to assembly editing');
} catch (error) {
  console.error(errors,await page.locator('#problem').innerText());
  throw error;
} finally {
  await browser.close();
}
