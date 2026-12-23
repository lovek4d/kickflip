// [Each command is declared once, and its tool and help are made from it](../docs/adr/2026-12-23-0156-each-command-is-declared-once-and-its-tool-and-help-are-made-from-it.md)
// A record's MCP tool (mcp-schema.mjs toolOf) and --help (bin/help.mjs recordLines).
import '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KEY, on, oneOf, path, value, words } from './command-record.mjs';
import { toolOf } from './mcp-schema.mjs';
import { recordLines } from './bin/help.mjs';

/** @type {import('./command-record.mjs').Command} */
const paint = {
  says: 'Paints the task.',
  more: 'The coat dries overnight.',
  helpHas: 'every colour',
  args: [KEY, { ...value('the wall, by name'), name: 'wall', label: 'wall-id' }],
  flags: {
    colour: oneOf(['red', 'blue'], 'the coat', { required: true }),
    text: words('what the thread says', { more: 'It is one line.' }),
    from: path('the pattern'),
    coat: value('each layer', { list: true }),
    fast: on('skip the primer'),
    drying: { kind: 'minutes', says: 'how long it dries', toolDefault: 4 },
    plan: { kind: 'retired' },
  },
  run: () => {},
};

test("a record's tool takes each argument and flag by its kind, points to the help it leaves out, and names no retired flag", () => {
  const tool = toolOf('item paint', paint);
  assert.equal(tool.description, 'Paints the task. kickflip board --site <route> item paint --help has every colour.');
  assert.deepEqual(tool.args, ['key', 'wall']);
  assert.deepEqual(tool.input, {
    type: 'object',
    properties: {
      key: { type: 'string', description: 'the task, <file>/<id> (hub/T-12)' },
      wall: { type: 'string', description: 'the wall, by name' },
      colour: { type: 'string', enum: ['red', 'blue'], description: 'the coat' },
      text: { type: 'string', description: 'what the thread says' },
      from: { type: 'string', description: 'the pattern; an absolute path' },
      coat: { type: 'array', items: { type: 'string' }, description: 'each layer' },
      fast: { type: 'boolean', description: 'skip the primer' },
      drying: { type: 'integer', description: 'how long it dries' },
    },
    required: ['key', 'wall', 'colour'],
    additionalProperties: false,
  });
  assert.deepEqual(tool.defaults, { drying: 4 });
  assert.deepEqual(tool.paths, ['from']);
});

test("a record's help opens with its signature, then gives each argument and flag a line, and names no retired flag", () => {
  assert.deepEqual(recordLines('item paint', paint), [
    '  item paint <file>/<id> <wall-id> --colour red|blue [flags]   Paints the task. The coat dries overnight.',
    '    <file>/<id>   the task, <file>/<id> (hub/T-12)',
    '    <wall-id>   the wall, by name',
    '    --colour red|blue   the coat',
    '    [--text <text>]   what the thread says. It is one line.',
    '    [--from <path>]   the pattern',
    '    [--coat <text>]…   each layer',
    '    [--fast]   skip the primer',
    '    [--drying <min>]   how long it dries',
  ]);
});

test('an argument the CLI takes as every word left is one text to a tool, and one that repeats is a list', () => {
  const said = { ...paint, flags: {}, args: [KEY, { ...value('the words'), name: 'words', rest: true }] };
  assert.equal(toolOf('item say', said).input.properties.words.type, 'string');
  const many = { ...paint, flags: {}, args: [{ ...value('the walls'), name: 'walls', list: true, optional: true }] };
  assert.equal(toolOf('item many', many).input.properties.walls.type, 'array');
  assert.deepEqual(toolOf('item many', many).input.required, []);
  assert.match(recordLines('item many', many)[0], /^  item many \[<walls>…\] /);
});

test('a long line of help wraps under its command, inside 118 columns', () => {
  const lines = recordLines('item paint', { ...paint, args: [], flags: {}, more: 'A sentence that says more. '.repeat(12).trim() });
  assert.ok(lines.length > 2);
  assert.ok(lines.every((line) => line.length <= 118));
  assert.ok(lines.slice(1).every((line) => /^ {6}\S/.test(line)));
});
