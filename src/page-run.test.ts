import { expect, test } from 'bun:test';
import { publishRun, runInPage } from './page-run.ts';

const worker = new URL('./fixtures/page-worker.ts', import.meta.url);
const read = async (url: string | undefined) => (await fetch(url!)).text();

test('a run hands over its events, its files and a viewer that links to them', async () => {
  const events: string[] = [];
  const { viewer, assetOutputs, fileNames } = await runInPage(worker, 'abc', event => events.push(event), new AbortController().signal);
  expect(events).toEqual(['Counting']);
  const count = assetOutputs?.[0]?.archive;
  expect(await read(count)).toBe('3');
  expect(fileNames[count!]).toBe('count.txt');
  // A name the run has no file for stays as it was written.
  expect(await read(viewer)).toBe(`<a href="${count}">run-file:other.txt</a>`);
});

test('a refused graph fails with the worker\'s words, and an abort ends a computation that never yields', async () => {
  await expect(runInPage(worker, '', () => {}, new AbortController().signal)).rejects.toThrow('Nothing to count');
  const stopped = new AbortController();
  await expect(runInPage(worker, 'forever', () => stopped.abort(new Error('Stopped')), stopped.signal)).rejects.toThrow('Stopped');
});

test('an output without its file is an error, not a dead link', () => {
  const page = { bytes: new Uint8Array(), type: 'text/html' };
  expect(() => publishRun({ files: { page }, viewer: 'page', assetOutputs: [{ key: 'map', archive: 'map.png' }] })).toThrow('no map.png');
  expect(() => publishRun({ files: {}, viewer: 'page', assetOutputs: [] })).toThrow('no page');
});
