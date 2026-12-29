import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PNG } from 'pngjs';

const { chromium }: typeof import('playwright-core') = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const [, , html, boiler, examples] = process.argv;
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors: string[] = [];
page.on('pageerror', e => errors.push(e.message));
page.setDefaultTimeout(12000);
const ready = () => page.getByText('Profile applied', {exact:false}).waitFor();
const choose = async (name: string) => {
  await page.getByRole('button', { name, exact:true }).click();
  await ready();
};
const shot = async (name: string) => {
  if (process.env.FAMILY_SCREENSHOTS)
    await page.screenshot({path:join(process.env.FAMILY_SCREENSHOTS,name+'.png')});
};
try {
  await page.goto(pathToFileURL(resolve(html!)).href);
  await ready();
  await shot('workshop');
  await checkMaps(boiler!);
  if (examples) {
    for (const [key,label,override] of [['service-panel','Service Panel','Warning 100%'],['copper-sleeve','Copper Sleeve','Oxidation 92%']] as const) {
      await page.getByLabel('Search assemblies').fill(key);
      await choose(label);
      assert.ok((await page.locator('#node-layers').innerText()).includes(override));
      await checkMaps(join(examples,key,'display.glb'));
      await shot(key);
    }
    await page.getByLabel('Search assemblies').fill('boiler');
    await choose('Boiler');
    assert.equal(await page.locator('#node-layers').innerText(),'');
  }
  await page.getByLabel('Detail level').selectOption('lod2');
  await ready();
  await page.getByLabel('UV density').check();
  await shot('density');
  await page.locator('#distance').fill('1');
  await ready();
  assert.equal(await page.getByLabel('Detail level').inputValue(), 'default');
  await page.getByLabel('Hurt').check();
  await page.getByLabel('Edit scope').selectOption('local');
  await page.getByLabel('Rain',{exact:true}).fill('91');
  await ready();
  const downloading = page.waitForEvent('download');
  await page.getByText('Save profile').click();
  const saved = await Bun.file(await (await downloading).path()).json();
  assert.equal(saved.overrides.boiler.layers.rain,0.91);
  assert.notEqual(saved.defaults.layers.rain,0.91);
  await page.getByLabel('Search assemblies').fill('crusader');
  await choose('Crusader');
  await page.getByLabel('Hit',{exact:true}).check();
  await page.getByLabel('Search assemblies').fill('townhouse');
  await choose('Townhouse Inside');
  await page.getByLabel('Walk route').check();
  await page.getByLabel('Collision').check();
  await shot('inside');
  await page.getByLabel('Storey section').selectOption('0');
  await shot('section');
  await page.getByRole('button',{name:'Enter',exact:true}).click();
  await page.getByRole('button',{name:'Next stop',exact:true}).click();
  await shot('walk');
  assert.deepEqual(errors,[]);
  console.log('Verified GLB pixels, local profile, level switch, role overlays and walk route');
} catch(error) {
  console.error(errors,await page.locator('#problem').innerText(),await page.locator('#state').innerText());
  throw error;
} finally {
  await browser.close();
}

async function checkMaps(file: string) {
  const bytes = Buffer.from(await Bun.file(file).arrayBuffer());
  const length = bytes.readUInt32LE(12);
  const model = JSON.parse(bytes.subarray(20,20+length).toString());
  const name = await page.getByLabel('Material',{exact:true}).inputValue();
  const material = model.materials.find((m: {name:string}) => m.name === name);
  for (const [i,field] of [material.pbrMetallicRoughness.baseColorTexture,material.normalTexture,material.pbrMetallicRoughness.metallicRoughnessTexture].entries()) {
    const view = model.bufferViews[model.images[model.textures[field.index].source].bufferView];
    const start = 28+length+(view.byteOffset ?? 0);
    const expected = PNG.sync.read(bytes.subarray(start,start+view.byteLength));
    const image = await page.locator('#maps canvas').nth(i).evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
    const actual = PNG.sync.read(Buffer.from(image.split(',')[1]!,'base64'));
    assert.equal(Buffer.compare(actual.data,expected.data),0, 'Texture mismatch '+i);
  }
}
