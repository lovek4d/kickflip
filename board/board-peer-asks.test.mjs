// docs/adr/2026-12-05-0202-hubs-stop-talking-over-the-tailnet.md: a board asks only boards on its own hub. The asks
// between hubs from before the cut keep rendering, and none of them waits on anything more.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import vm from 'node:vm';
import { boardWith, boardsManifest, home, lines, site, write, at } from './board-fixture.mjs';
import { eventLog } from '../shared/test-helpers.mjs';
import { boardAskWaits, buildBoard } from './domain.mjs';
import { appendEvent, listBoards } from '../hub/boards.mjs';

const QUESTION = 'Why does land rebase first?';
const setUp = () => {
  boardsManifest();
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: [{ id: 'A1', title: 'feat: shared header', lane: 'progress' }] });
};
const events = (route) => eventLog(site(route));
// listBoards reads the manifest under HOME.
const asHome = (t) => {
  const saved = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { process.env.HOME = saved; });
};

// A stand-in for this hub's loopback that records every request, so a test can say none went to it. → {port, got}
async function localHub(t) {
  const got = [];
  const server = http.createServer((req, res) => { got.push(`${req.method} ${req.url}`); res.writeHead(404).end(); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { port: String(server.address().port), got };
}

test('ask <hub>/<route> is refused as a board this hub lacks, records nothing and calls no hub', async (t) => {
  setUp();
  const hub = await localHub(t);
  const r = await boardWith(['ask', 'macb/audit', QUESTION, '--from', 'w/A1', '--site', 'orch'], { KICKFLIP_HUB_PORT: hub.port });
  assert.equal(r.code, 1);
  assert.match(r.err, /ask macb\/audit: no board at \/macb\/audit in the hub's manifest; the boards are orch, audit/);
  assert.deepEqual(hub.got, []);
  assert.equal(fs.existsSync(site('orch', 'data', 'board-asks.jsonl')), false);
  assert.equal(fs.existsSync(site('orch', 'data', 'threads', 'w__A1.jsonl')), false);
});

test('boards lists only this hub\'s boards and calls no hub', async (t) => {
  setUp();
  const hub = await localHub(t);
  const r = await boardWith(['boards'], { KICKFLIP_HUB_PORT: hub.port });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, 'orch: Orch\naudit: Audit\n');
  assert.deepEqual(hub.got, []);
});

test('an old question from another hub still reads <hub>/<route> in the waits and the New strip, and answering it ends its wait here, sending nothing', async (t) => {
  setUp();
  asHome(t);
  const from = { hub: 'maca', host: 'maca.tail1234.ts.net', route: 'orch', title: 'Orch', key: 'w/A1', ref: 'A1', id: 'q1' };
  const id = await appendEvent(listBoards().find((b) => b.route === 'audit'), 'board-ask', { text: QUESTION, from });
  const [wait] = boardAskWaits(events('audit'));
  assert.equal(wait.ref, 'maca/orch · A1');
  const built = buildBoard({ files: [], events: events('audit'), working: {} });
  assert.deepEqual(built.boardAsks[0].from, { words: 'maca/orch · A1', link: 'https://maca.tail1234.ts.net/orch/#selectedCard=w%2FA1' });
  const context = vm.createContext({ Date, location: { hostname: 'macb.ts.net', host: 'macb.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout });
  for (const file of ['ui-icon-text.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-try.js', 'ui-cards.js', 'ui-markdown.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
  const html = context.BoardUI.newStrip(context.BoardUI.newEntries({ items: [], merges: [], boardAsks: built.boardAsks }, {}));
  assert.match(html, /<a class="new-source" href="https:\/\/maca.tail1234.ts.net\/orch\/#selectedCard=w%2FA1" target="_blank" rel="noopener">Asked from maca\/orch · A1<\/a>/);

  const hub = await localHub(t);
  const r = await boardWith(['answer', id, '--text', 'So the tests run on what lands', '--site', 'audit'], { KICKFLIP_HUB_PORT: hub.port });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, `answered maca/orch's question ${id}\nnot sent: hubs no longer talk to each other, so maca/orch doesn't get it\n`);
  assert.deepEqual(hub.got, []);
  assert.deepEqual(boardAskWaits(events('audit')), []);
});

test('an old ask to another hub reads its answer, or that none comes, and waits on nothing', async (t) => {
  setUp();
  fs.mkdirSync(site('orch', 'data'), { recursive: true });
  fs.writeFileSync(site('orch', 'data', 'board-asks.jsonl'), [
    { id: 'q1', to: 'macb/audit', text: QUESTION, key: 'w/A1', at: '2026-11-20T10:00:00.000Z' },
    { id: 'q2', to: 'macb/learn', text: 'Who owns the glossary?', at: '2026-11-20T10:01:00.000Z' },
  ].map((a) => JSON.stringify(a)).join('\n') + '\n');
  fs.appendFileSync(site('orch', 'data', 'events.jsonl'), JSON.stringify({ id: 'e1', ts: '2026-11-20T11:00:00.000Z', kind: 'board-answer', data: { id: 'q1', from: { hub: 'macb', route: 'audit', title: 'Audit' }, key: 'w/A1', question: QUESTION, text: 'Because CI' } }) + '\n');
  const expected = `q1 macb/audit: ${QUESTION}\n  answered: Because CI\nq2 macb/learn: Who owns the glossary?\n  no answer: hubs no longer talk to each other\n`;
  assert.equal((await boardWith(['asks', '--site', 'orch'])).out, expected);
  const waited = await boardWith(['asks', '--wait', '--timeout', '0.01', '--site', 'orch']);
  assert.equal(waited.code, 0, waited.err);
  assert.equal(waited.out, expected);
});
