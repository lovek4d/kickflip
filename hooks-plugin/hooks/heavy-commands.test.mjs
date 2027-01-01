// [A busy host holds only heavy work](../../docs/adr/2026-12-31-2350-a-busy-host-holds-only-heavy-work.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heavyIn } from './heavy-commands.mjs';

const TESTS = 'a run of more than one test file';
const SIMULATOR = 'a simulator command';

test('a run that names no test file, a folder, a glob, a variable or more than one file is heavy', () => {
  for (const line of [
    'node --test', 'node --test a.test.mjs b.test.mjs', 'node --test "board/*.test.mjs"', 'node --test board/', 'for f in a b; do node --test $f; done',
    'fd test | xargs node --test', 'node --test a.test.mjs && node --test b.test.mjs', 'cd x && CI=1 npm test 2>&1 | tail', 'bash -c "npm test"',
    'npm t', 'pnpm --filter web test', 'npm run test:unit', 'yarn jest', 'npm exec jest', 'npx vitest run', 'npx jest src', 'python -m pytest', 'go test ./...', './gradlew test',
  ]) assert.equal(heavyIn(line), TESTS, line);
});

test('one test file, a type check and everything else go ahead', () => {
  for (const line of [
    'node --test a.test.mjs', 'node --import ./setup.mjs --test-reporter tap --test a.test.mjs | tail -5', 'timeout 60 node --test board/a.test.mjs --test-name-pattern "x y"',
    'npx -y jest a.test.js -t "does it"', 'npm test -- a.test.js', 'npx vitest run a.test.ts', 'npx playwright test a.spec.ts:12', 'uv run pytest tests/a.py::test_x',
    'npx tsc -p .', 'npm run test:types', 'npm run build', 'npm install jest', 'npx playwright install', 'npx jest --listTests', 'make build',
    'node run.mjs --test a b', 'echo "npm test"', 'rg jest src',
    'kickflip board --site x turn -- npm test', 'node board.mjs turn -- npx jest',
  ]) assert.equal(heavyIn(line), null, line);
});

test('a command that builds for a simulator, or starts or fills one, is heavy; one that only asks or takes a screenshot is not', () => {
  for (const line of ['xcodebuild -scheme A build', 'xcrun simctl boot X', 'open -a Simulator', 'npx expo run:ios', 'maestro test flow.yaml', 'emulator -avd Pixel']) assert.equal(heavyIn(line), SIMULATOR, line);
  for (const line of ['xcodebuild -list', 'xcrun simctl list', 'xcrun simctl io booted screenshot x.png', 'open -a Safari', 'emulator -list-avds', 'npx expo start']) assert.equal(heavyIn(line), null, line);
});
