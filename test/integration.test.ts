// Which test files the integration run accepts, checked on the reports of real `bun test` runs.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describeRun, findProblems, integrationNames, readCases } from '../scripts/integration.ts';

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'integration-report-'));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

async function problems(name: string, body: string) {
  const file = join(dir, name + '.test.ts'), report = join(dir, name + '.xml');
  await Bun.write(file, `import { beforeAll, expect, test } from 'bun:test';\n${body}\n`);
  const child = Bun.spawn([process.execPath, 'test', file, '--reporter=junit', `--reporter-outfile=${report}`],
    { cwd: dir, stdout: 'ignore', stderr: 'ignore' });
  const code = await child.exited;
  return findProblems(readCases(await readFile(report, 'utf8')), code);
}

test('passing tests are accepted', async () => {
  expect(await problems('good', `test('a', () => {}); test('b', () => expect(1).toBe(1));`)).toEqual([]);
});

test('a failed test is named with its reason, and passing neighbours are not', async () => {
  const found = await problems('bad', `test('a', () => {}); test('5 < 6 & "7"', () => { throw new Error('too small'); });`);
  expect(found).toEqual(['5 < 6 & "7": too small']);
});

test('a skipped test, an empty file and a failed setup all fail', async () => {
  expect(await problems('skip', `test('a', () => {}); test.skip('later', () => {});`)).toEqual(['later: skipped']);
  expect(await problems('empty', '')).toEqual(['no test ran']);
  expect((await problems('setup', `beforeAll(() => { throw new Error('no Blender'); }); test('a', () => {});`)).join()).toBe('setup or cleanup: no Blender');
  expect((await problems('import', `throw new Error('no kernel');`)).join()).toContain('no kernel');
});

// The run starts a file with `bun test` and no arguments. A script that checks at its top level, or that reads the
// paths of a built kit from its arguments, fails there every night whatever the product does: name it *.check.ts.
test('every integration is a bun test file that reads no arguments', async () => {
  const names = await integrationNames();
  expect(names).toContain('stock-build');
  for (const name of names) {
    const source = await readFile(join(import.meta.dir, name + '.integration.ts'), 'utf8');
    const found = { name, callsTest: /from 'bun:test'/.test(source) && /\btest[.(]/.test(source), readsArguments: source.includes('process.argv') };
    expect(found).toEqual({ name, callsTest: true, readsArguments: false });
  }
});

test('a test process that dies without a report fails', () => {
  expect(findProblems([], 137)).toEqual(['no test ran']);
  expect(findProblems([{ name: 'a', status: 'pass', message: '' }], 1)).toEqual(['exited with code 1']);
});

test('the issue names the test and the revisions, and hides the home directory', () => {
  const text = describeRun([{ name: 'bake', problems: ['maps: 2 of 3'], tail: `at ${homedir()}/x.ts` }], ['asset-tooling `abc`'], '/logs');
  for (const part of ['### bake', 'maps: 2 of 3', '- asset-tooling `abc`', 'at ~/x.ts']) expect(text).toContain(part);
  expect(text).not.toContain(homedir());
});
