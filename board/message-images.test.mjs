import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { at, board, home, lines, site, write } from './board-fixture.mjs';
import { toolOf } from './mcp-schema.mjs';
import { THREAD_COMMANDS } from './thread-commands.mjs';
import { threadOf } from './thread.mjs';
import { withReply } from './snapshot.mjs';
import { UPLOAD_LIMIT } from './uploads.mjs';

// A 4 by 2 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAEklEQVR4nGP4z8AAR0DEwMAAAD/bB/kHm9vOAAAAAElFTkSuQmCC', 'base64');
const picture = (name, bytes = PNG) => { const file = path.join(home, name); fs.writeFileSync(file, bytes); return file; };
const uploads = () => { try { return fs.readdirSync(site('orch', 'data', 'uploads')).filter((f) => f !== '.meta'); } catch { return []; } };
const thread = (key = 'w__A1') => { try { return lines(site('orch', 'data', 'threads', `${key}.jsonl`)); } catch { return []; } };
const replies = () => { try { return fs.readdirSync(site('orch', 'data', 'replies')); } catch { return []; } };
const shape = (f) => ({ name: f.name, url: /^uploads\/\d+-/.test(f.url), type: f.type, size: f.size, stored: fs.readFileSync(f.path).equals(PNG) });
const stored = (name) => ({ name, url: true, type: 'image/png', size: PNG.length, stored: true });

test('thread --image keeps one or several images on its line, in the owner\'s shape', async () => {
  const one = await board('thread', 'w/A1', '--site', 'orch', '--text', 'Look.', '--image', picture('one.png'));
  assert.equal(one.code, 0, one.err);
  const two = await board('thread', 'w/A1', '--site', 'orch', '--text', 'Both.', '--image', picture('a b.png'), '--image', picture('c.png'));
  assert.equal(two.code, 0, two.err);
  const [first, second] = thread();
  assert.deepEqual(first.files.map(shape), [stored('one.png')]);
  assert.deepEqual(second.files.map(shape), [stored('a b.png'), stored('c.png')]);
  const drawn = threadOf('w/A1', { lines: thread() });
  assert.deepEqual(drawn.map((m) => m.files.length), [1, 2]);
});

test('an image\'s type is read from its bytes, whatever its name says', async () => {
  const r = await board('thread', 'w/A1', '--site', 'orch', '--text', 'Look.', '--image', picture('shot'));
  assert.equal(r.code, 0, r.err);
  assert.equal(thread()[0].files[0].type, 'image/png');
});

test('reply --image on an event keeps its images beside the reply, which alone holds the words', async () => {
  const r = await board('reply', 'e1', '--site', 'orch', '--text', 'Done.', '--image', picture('one.png'), '--image', picture('two.png'));
  assert.equal(r.code, 0, r.err);
  assert.equal(fs.readFileSync(site('orch', 'data', 'replies', 'e1.md'), 'utf8'), 'Done.', 'what goes to a ticket or Slack has no images');
  const event = await withReply(site('orch'), { id: 'e1', kind: 'ask', data: {} });
  assert.deepEqual(event.reply.files.map(shape), [stored('one.png'), stored('two.png')]);
  await board('reply', 'e1', '--site', 'orch', '--text', 'And again.');
  const later = await withReply(site('orch'), { id: 'e1', kind: 'ask', data: {} });
  assert.equal(later.reply.files, undefined);
  assert.equal(later.replies[0].files.length, 2);
});

test('reply --image on the task an ask became puts them on its thread line', async () => {
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: [{ id: 'T-1', title: 'ask', from_ask: 'e1', phase: 'discussing' }] });
  const r = await board('reply', 'w/T-1', '--site', 'orch', '--text', 'Like this.', '--image', picture('one.png'));
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(thread('w__T-1').at(-1).files.map(shape), [stored('one.png')]);
});

const refusals = () => ({
  'a missing file': [path.join(home, 'gone.png'), /gone\.png can't be read/],
  'a folder': [home, /can't be read|is not a file/],
  'a file that is no image': [picture('notes.png', Buffer.from('just words')), /notes\.png is not an image/],
  'a file past the limit': [picture('big.png', Buffer.concat([PNG, Buffer.alloc(UPLOAD_LIMIT)])), /at most 20 MB/],
});

test('a refused image leaves no upload, line or reply, though another image was fine', async () => {
  for (const [what, [bad, says]] of Object.entries(refusals())) {
    for (const [command, ...args] of [['thread', 'w/A1'], ['reply', 'e1']]) {
      const r = await board(command, ...args, '--site', 'orch', '--text', 'Look.', '--image', picture('fine.png'), '--image', bad);
      assert.notEqual(r.code, 0, `${command}: ${what}`);
      assert.match(r.err, says, `${command}: ${what}`);
      assert.deepEqual([uploads(), thread(), replies()], [[], [], []], `${command}: ${what}`);
    }
  }
});

test('a command refused for another reason leaves no upload', async () => {
  const image = picture('one.png');
  for (const args of [['thread', 'w/A1', '--text', 'x'.repeat(20_000)], ['thread', 'w/A1', '--text', 'Tap Start.'], ['reply', 'e9', '--text', 'x'], ['reply', 'w/A1', '--text', 'x']]) {
    const r = await board(...args, '--site', 'orch', '--image', image);
    assert.notEqual(r.code, 0, args.join(' '));
    assert.deepEqual(uploads(), [], args.join(' '));
  }
  const quiet = await board('reply', 'e1', '--site', 'orch', '--no-reply', '--image', image);
  assert.match(quiet.err, /takes nothing else/);
});

test('both tools take image paths, repeatable and absolute', () => {
  for (const name of ['reply', 'thread']) {
    const tool = toolOf(name, THREAD_COMMANDS[name]);
    assert.equal(tool.input.properties.image.type, 'array', name);
    assert.ok(tool.paths.includes('image'), name);
  }
});

test('the thread draws each image of a line and of a reply as the owner\'s are', () => {
  const context = vm.createContext({ location: { hostname: 'x', host: 'x' }, navigator: { onLine: true }, setTimeout, clearTimeout });
  for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-threads.js', 'ui-markdown.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
  const files = [1, 2, 3, 4, 5].map((n) => ({ name: `${n}.png`, url: `uploads/${n}-${n}.png`, type: 'image/png', size: 1 }));
  const thumbs = (html) => [...html.matchAll(/class="file-thumb" href="([^"]+)"/g)].map((m) => m[1]);
  const line = context.BoardUI.threadMessages([{ ts: '2026-12-01T10:00:00Z', who: 'claude', text: 'Look.', files }]);
  assert.deepEqual(thumbs(line), files.map((f) => f.url));
  assert.deepEqual(thumbs(context.BoardUI.replyBody({ md: 'Look.', files })), files.map((f) => f.url));
});
