import { existsSync } from 'node:fs';
import { inspect } from '../src/inspection/compare';

const args = Bun.argv.slice(2);
const strict = args.at(-1) === '--strict';
if (strict) args.pop();
const [before, after, out, option, repeat, ...rest] = args;
if (!before || !after || !out || rest.length || (args.length !== 3 && (option !== '--repeat' || !repeat)) || existsSync(out)) {
  console.error('Usage: bun run inspect-world BEFORE AFTER NEW_DIRECTORY [--repeat CONTROL] [--strict]');
  process.exit(2);
}
try {
  const flagged = await inspect(before, after, out, repeat);
  console.log(out + '/index.html · ' + flagged + ' views need review');
  if (strict && flagged) process.exitCode = 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 2;
}
