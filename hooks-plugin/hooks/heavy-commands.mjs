// [A busy host holds only heavy work](../../docs/adr/2026-12-31-2350-a-busy-host-holds-only-heavy-work.md)
// Which commands an agent types are heavy, so builder-guard.mjs sends them through `turn` while the host is busy: a run
// of more than one test file, and a command that builds for or starts a simulator. One test file, a type check and
// everything else go ahead.
import { shellCommands } from '../../shared/shell-commands.mjs';

// Flags whose next word is their value, a file or a word that reads as one among them.
const VALUED = new Set(['-r', '--require', '--import', '--loader', '--experimental-loader', '--env-file', '-C', '--conditions', '-c', '--config', '--project', '--tsconfig', '--reporter', '--outputFile', '-o', '--output', '--prefix', '--dir', '--cwd', '--filter', '-F', '-w', '--workspace',
  '--test-reporter', '--test-reporter-destination', '--test-name-pattern', '--test-skip-pattern', '--test-concurrency', '--test-timeout', '--test-shard']);
// A flag that has a runner print what it would do, or what it is.
const PRINTS = new Set(['-h', '--help', '--version', '--listTests', '--list', '--collect-only']);
const ONE_FILE = /^[^*?[\]{}$`]*\.[a-z]+(::.*|:\d+)?$/i;

const positionals = (args) => args.filter((a, i) => !a.startsWith('-') && !VALUED.has(args[i - 1]));

// How many test files a runner's args name: Infinity for none (the whole suite) or a word that may be many, such as a
// folder, a glob or a variable. A word after a flag may be the flag's own value, so it counts only when it is a file.
function filesIn(args) {
  let files = 0;
  for (const [i, arg] of args.entries()) {
    if (arg.startsWith('-') || VALUED.has(args[i - 1])) continue;
    if (ONE_FILE.test(arg)) files++;
    else if (!args[i - 1]?.startsWith('-') || args[i - 1] === '--') return Infinity;
  }
  return files || Infinity;
}

const MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
// The words that only launch the command after them, by program: a subcommand that does, or null for every one.
const LAUNCHERS = { npx: null, bunx: null, npm: ['exec', 'x'], pnpm: ['exec', 'dlx'], yarn: ['exec', 'dlx', 'run'], bun: ['x'], uv: ['run'], poetry: ['run'], bundle: ['exec'], python: ['-m'], python3: ['-m'] };
// A test runner's subcommand that runs tests, null for a runner that needs none.
const RUNNERS = {
  jest: null, vitest: null, mocha: null, ava: null, pytest: null, rspec: null, phpunit: null,
  playwright: ['test'], cypress: ['run'], go: ['test'], cargo: ['test', 'nextest'], swift: ['test'], deno: ['test'], mix: ['test'], rake: ['test', 'spec'],
  dotnet: ['test'], flutter: ['test'], bazel: ['test'], gradle: ['test', 'check'], gradlew: ['test', 'check'], mvn: ['test', 'verify'], mvnw: ['test', 'verify'], make: ['test', 'check'],
};
const testScript = (name) => /(^|:)(test|e2e)(:|$)/.test(name) && !/type|lint/.test(name);

// How many test files the command words run, 0 when it runs none.
/** @param {string[]} words @returns {number} */
function testFiles([name, ...args]) {
  if (args.some((a) => PRINTS.has(a))) return 0;
  if (name === 'node') {
    const at = args.indexOf('--test');
    return at >= 0 && !positionals(args.slice(0, at)).length ? filesIn(args.slice(at + 1)) : 0;
  }
  if (name in LAUNCHERS) {
    const by = LAUNCHERS[name];
    // The launched program is the first word past the launcher's own flags.
    const from = by ? args.findIndex((a) => by.includes(a)) + 1 : 0;
    const rest = args.slice(from);
    const program = rest.findIndex((a) => !a.startsWith('-'));
    if ((!by || from) && (rest[program] in RUNNERS || rest[program] in LAUNCHERS)) return testFiles(rest.slice(program));
  }
  if (MANAGERS.has(name)) {
    const [command, script] = positionals(args);
    const run = command === 'run' || command === 'run-script' ? script : command;
    // `yarn jest` runs the package's own jest.
    if (name !== 'npm' && run in RUNNERS) return testFiles(args.slice(args.indexOf(run)));
    if (!run || !(testScript(run) || (name === 'npm' && run === 't'))) return 0;
    return filesIn(args.slice(args.indexOf(run) + 1));
  }
  if (!(name in RUNNERS)) return 0;
  const by = RUNNERS[name];
  if (!by) return filesIn(args[0] === 'run' ? args.slice(1) : args);
  const at = args.findIndex((a) => by.includes(a));
  return at >= 0 ? filesIn(args.slice(at + 1)) : 0;
}

const XCODE_PRINTS = new Set(['-version', '-list', '-showsdks', '-showBuildSettings', '-showdestinations', '-help']);
const SIMCTL = new Set(['boot', 'clone', 'create', 'install', 'launch']);

// Whether the command words builds for a simulator, or starts or fills one.
/** @param {string[]} words @returns {boolean} */
function simulates([name, ...args]) {
  if (name === 'npx' || name === 'bunx') return args.length > 0 && simulates(args.filter((a, i) => i || !a.startsWith('-')));
  if (name === 'xcodebuild') return !args.some((a) => XCODE_PRINTS.has(a));
  if (name === 'xcrun') return simulates(args);
  if (name === 'simctl') return SIMCTL.has(positionals(args)[0]);
  if (name === 'open') return args.some((a) => /^Simulator(\.app)?$/.test(a));
  if (name === 'emulator') return args.some((a) => a === '-avd' || a.startsWith('@'));
  if (name === 'maestro' || name === 'detox') return args.includes('test');
  return (name === 'expo' || name === 'react-native') && args.some((a) => /^run[:-](ios|android)$/.test(a));
}

// What is heavy in a shell line, in words, or null. Its commands' test files count together.
export function heavyIn(line) {
  const commands = shellCommands(line).filter((c) => c.words?.length);
  if (commands.some((c) => simulates(c.words))) return 'a simulator command';
  const files = commands.map((c) => { const count = testFiles(c.words); return count && c.xargs ? Infinity : count; });
  return files.reduce((a, b) => a + b, 0) > 1 ? 'a run of more than one test file' : null;
}
