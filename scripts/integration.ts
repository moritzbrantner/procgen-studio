// Run every real producer integration (test/*.integration.ts) against the revisions in producers.json. Each is a
// `bun test` file that needs no arguments. A check of a kit or library that someone built is a test/*.check.ts script
// and is run by hand with its paths. The nightly systemd timer calls this with --report. See README.md, "Run the real
// integrations every night".
//
//   bun run integration [--report] [NAME ...]     NAME is a test file without .integration.ts, e.g. bake
//
// Logs go to artifacts/integration/<time>/. A failed, skipped or empty test file fails the run. With --report, a failed
// run also opens the tracking issue, or comments on it while it is open.
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { checkoutRevision, pinnedCheckout } from '../src/producers.ts';

const root = resolve(import.meta.dir, '..');
const suffix = '.integration.ts';
const issueTitle = 'Nightly producer integrations fail';

/** Tests that need something `bun run producers` does not fetch. They run only when named, with their README's setup. */
const skippedByChoice: Record<string, string> = {
  'field-path': 'needs the wfc-simple-tiled binary from rust-kernels, which has no pin (FIELD_PATH_WFC_KERNEL)',
  foliage: 'needs the kits fetched into ../worldgen, which the pinned Worldgen does not have',
};
/** These point a test at another checkout than the pinned one. */
const overrides = [
  'ASSET_TOOLING_ROOT',
  'FIELD_PATH_ASSET_TOOLING',
  'GEOMETRY_ASSET_TOOLING',
  'WORKFLOW_EDITOR_TEST_DIR',
  'WORKFLOW_RUNNER_TEST_DIR',
  'WORLDGEN_TEST_DIR',
];

/** The integrations by name. The run starts each with `bun test` and nothing else, so each has to be such a test file. */
export const integrationNames = async () =>
  (await readdir(join(root, 'test'))).filter((file) => file.endsWith(suffix)).map((file) => basename(file, suffix)).sort();

type Case = { name: string; status: 'pass' | 'fail' | 'skip'; message: string };
type Failure = { name: string; problems: string[]; log: string };

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (text: string) =>
  text.replace(/&(?:#(\d+)|(\w+));/g, (all, code, name) => (code ? String.fromCodePoint(+code) : (entities[name] ?? all)));
const attribute = (tag: string, name: string) => unescape(tag.match(new RegExp(` ${name}="([^"]*)"`))?.[1] ?? '');

/** The tests in a Bun JUnit report. */
export function readCases(xml: string): Case[] {
  return [...xml.matchAll(/<testcase ([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)].map(([, tag, body = '']) => ({
    // Bun reports a failed beforeAll or afterAll as one unnamed test.
    name: attribute(' ' + tag, 'name').replace(/^\(unnamed\)$/, 'setup or cleanup'),
    status: body.includes('<failure') ? 'fail' : body.includes('<skipped') ? 'skip' : 'pass',
    message: attribute(body, 'message').trim(),
  }));
}

/** Why a test file does not count as passed; empty when it does. Bun itself exits 0 for skipped and for missing tests. */
export function findProblems(cases: Case[], exitCode: number): string[] {
  const problems = cases
    .filter(({ status }) => status !== 'pass')
    .map(({ name, status, message }) => (status === 'skip' ? `${name}: skipped` : `${name}: ${message || 'failed'}`));
  if (!cases.length) problems.push('no test ran');
  if (exitCode !== 0 && !problems.length) problems.push(`exited with code ${exitCode}`);
  return problems;
}

let current: Bun.Subprocess | undefined;
let lastLog = '';
let stopped = false;

/** Run one command with its output in `log`, and return its exit code. */
async function run(command: string[], log: string, { cwd = root, env = process.env as Record<string, string | undefined> } = {}) {
  if (stopped) throw new Error('not run: the run was stopped');
  lastLog = log;
  const file = Bun.file(log);
  current = Bun.spawn(command, { cwd, env, stdin: 'ignore', stdout: file, stderr: file });
  const code = await current.exited;
  if (stopped) throw new Error('stopped while running, for example by the time limit of the systemd unit');
  return code;
}

/** Everything the tests need: the pinned checkouts, and the sources, scans and Blender that Asset Tooling pins itself. */
async function fetchInputs(directory: string) {
  const assets = pinnedCheckout('asset-tooling');
  const steps: [string, string[], string?][] = [
    ['install', ['bun', 'install', '--frozen-lockfile']],
    ['producers', ['bun', 'run', 'producers']],
    ['world-sources', ['bun', 'scripts/fetch-world-sources.ts', '--infinigen'], assets],
    ['lfs-install', ['git', 'lfs', 'install', '--local'], assets],
  ];
  const step = async (name: string, command: string[], cwd = root) => {
    const log = join(directory, `fetch-${name}.log`);
    if ((await run(command, log, { cwd })) !== 0) throw new Error(`${command.join(' ')} failed, see fetch-${name}.log`);
    return (await readFile(log, 'utf8')).trim();
  };
  for (const [name, command, cwd] of steps) await step(name, command, cwd);

  const { ROCK_SURFACE_SCANS } = await import(join(assets, 'src/mesh-operations.ts'));
  // The publish test builds the whole limestone kit.
  const { LIMESTONE_KIT } = await import(join(assets, 'scripts/build-limestone-rocks.ts'));
  const sources = new Set([...Object.values(ROCK_SURFACE_SCANS), ...Object.values(LIMESTONE_KIT.sources)]);
  const scans = [...sources].map((id) => `assets/canonical/${id}/**`);
  await step('scans', ['git', 'lfs', 'pull', `--include=${scans.join(',')}`], assets);

  const blender = await step('blender-path', ['python3', 'scripts/blender-executable.py'], assets);
  // The installer reads the whole archive again even when Blender is already there.
  if (!(await Bun.file(blender).exists())) {
    const target = await step('blender-directory', ['python3', 'scripts/blender-executable.py', '--install-directory'], assets);
    await step('blender', ['bun', 'scripts/install-blender.ts', target], assets);
  }
  return blender;
}

async function runTest(name: string, directory: string, env: Record<string, string | undefined>): Promise<string[]> {
  const report = join(directory, name + '.xml');
  // Every Blender test takes the machine's one GPU lease, so the files also run one at a time.
  const code = await run(
    ['heavy', '--gpu', 'bun', 'test', `./test/${name}${suffix}`, '--reporter=junit', `--reporter-outfile=${report}`],
    join(directory, name + '.log'),
    { env }
  );
  const cases = readCases(await readFile(report, 'utf8').catch(() => ''));
  for (const { name: test, status } of cases) console.log(`  ${status}  ${test}`);
  return findProblems(cases, code);
}

/** The issue text for a failed run. Paths below the home directory are shortened, since the issue is public. */
export function describeRun(failures: (Omit<Failure, 'log'> & { tail: string })[], revisions: string[], directory: string) {
  const text = [
    'The scheduled run of the real producer integrations failed.',
    revisions.map((line) => '- ' + line).join('\n'),
    ...failures.map(({ name, problems, tail }) =>
      [`### ${name}`, '````text\n' + problems.join('\n').slice(0, 4000) + '\n````',
        ...(tail ? ['<details><summary>End of the log</summary>\n\n````text\n' + tail + '\n````\n\n</details>'] : []),
      ].join('\n\n')
    ),
    `Logs: \`${directory}\`. Repeat it with \`bun run integration\` and the names above.`,
  ].join('\n\n');
  // GitHub refuses a body over 65536 characters.
  return text.replaceAll(homedir(), '~').slice(0, 60000);
}

async function report(body: string) {
  const gh = async (...args: string[]) => {
    const child = Bun.spawn(['gh', ...args], { cwd: root, stdin: new Blob([body]), stdout: 'pipe', stderr: 'inherit' });
    const text = await new Response(child.stdout).text();
    if ((await child.exited) !== 0) throw new Error(`gh ${args.slice(0, 2).join(' ')} failed`);
    return text.trim();
  };
  const open: { number: number; title: string }[] = JSON.parse(
    await gh('issue', 'list', '--state', 'open', '--limit', '1000', '--json', 'number,title')
  );
  const issue = open.find(({ title }) => title === issueTitle);
  return issue
    ? gh('issue', 'comment', String(issue.number), '--body-file', '-')
    : gh('issue', 'create', '--title', issueTitle, '--body-file', '-');
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { report: { type: 'boolean' } } });
  const all = await integrationNames();
  const unknown = [...positionals, ...Object.keys(skippedByChoice)].filter((name) => !all.includes(name));
  if (unknown.length) throw new Error(`No such integration: ${unknown.join(', ')}. Choose from ${all.join(', ')}`);
  const names = positionals.length ? positionals : all.filter((name) => !Object.hasOwn(skippedByChoice, name));

  const directory = join(root, 'artifacts/integration', new Date().toISOString().replaceAll(':', '-'));
  const temporary = join(directory, 'tmp');
  await mkdir(temporary, { recursive: true });
  process.on('SIGTERM', () => {
    stopped = true;
    current?.kill();
  });

  const lines: string[] = [];
  const say = (line: string) => {
    lines.push(line);
    console.log(line);
  };
  const failures: Failure[] = [];
  const fail = (name: string, problems: string[], log = '') => {
    failures.push({ name, problems, log });
    say(`FAIL ${name}\n${problems.map((line) => '     ' + line).join('\n')}`);
  };

  const pins: Record<string, { repository: string; revision: string }> = JSON.parse(await readFile(join(root, 'producers.json'), 'utf8'));
  const studio = checkoutRevision(root);
  const revisions = [
    `procgen-studio \`${studio.revision}\`${studio.dirty ? ' with local edits' : ''}`,
    ...Object.entries(pins).map(([name, { repository, revision }]) => `${name} [\`${revision}\`](${repository}/commit/${revision})`),
  ];
  revisions.forEach(say);
  if (!positionals.length) for (const [name, reason] of Object.entries(skippedByChoice)) say(`SKIP ${name}: ${reason}`);

  try {
    const blender = await fetchInputs(directory);
    const edited = Object.keys(pins).filter((name) => checkoutRevision(pinnedCheckout(name)).dirty !== false);
    if (edited.length) throw new Error(`Local edits in .producers: ${edited.join(', ')}`);
    const env: Record<string, string | undefined> = { ...process.env, ASSET_TOOLING_BLENDER: blender, BLENDER_TESTS: '1', TMPDIR: temporary };
    for (const name of overrides) delete env[name];
    for (const name of names) {
      const started = Date.now();
      const problems = await runTest(name, directory, env).catch((error) => [error.message]);
      if (problems.length) fail(name, problems, join(directory, name + '.log'));
      else say(`PASS ${name} (${Math.round((Date.now() - started) / 1000)} s)`);
    }
  } catch (error) {
    fail('fetch', [error instanceof Error ? error.message : String(error)], lastLog);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }

  say(`Logs: ${directory}`);
  await writeFile(join(directory, 'summary.txt'), lines.join('\n') + '\n');
  if (!failures.length) return;
  process.exitCode = 1;
  if (!values.report) return;
  const tails = await Promise.all(failures.map(async ({ log, ...failure }) => {
    const text = log ? await readFile(log, 'utf8').catch(() => '') : '';
    return { ...failure, tail: text.trimEnd().split('\n').slice(-40).join('\n').slice(-4000) };
  }));
  console.log(await report(describeRun(tails, revisions, directory)));
}

if (import.meta.main) {
  // Worldgen is built with Cargo, which rustup installs here. The systemd unit's PATH does not have it.
  process.env.PATH += ':' + join(homedir(), '.cargo/bin');
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
