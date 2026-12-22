// docs/adr/2026-12-08-2330-a-message-that-wants-the-owners-answer-gets-a-private-recommended-reply.md
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { startBoard } from '../shared/start-board.mjs';

const context = vm.createContext({ location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui.js', 'draft-box.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-threads.js', 'ui-markdown.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;
const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&(amp|lt|gt|quot|#39);/g, (e) => ENTITIES[e]).replace(/\s+/g, ' ').trim();
const url = 'https://acme.slack.com/archives/D2/p2000?thread_ts=1.1&cid=D2';

// [The owner's confirmed tap sends a recommended reply](../docs/adr/2026-12-14-1830-the-owners-confirmed-tap-sends-a-recommended-reply.md)
test("a recommended reply is the orchestrator's private line whose footer sends it, then reads sending, sent or not sent with Retry", () => {
  const drawn = (recommend) => ui.threadMessages([{ ts: '2026-12-08T10:06:00Z', who: 'claude', text: 'Friday, once "the review" lands.', recommend: { id: 'r1', source: 'github', url, ...recommend } }]);
  const open = drawn({ state: 'open', by: 'Ann' });
  // No Copy or Open message: the footer's last parts are send ↗ and skip.
  assert.match(text(open), /^Orchestrator Friday, once "the review" lands\. [^·]+ · Private · send · skip$/);
  assert.match(open, /<button type="button" class="link-text" data-recommend-dismiss="r1">skip<\/button>/);
  assert.doesNotMatch(open, /Copy|Open message|data-copy-recommend/);
  assert.match(open, /<button type="button" class="link-text send-tap" data-recommend-send="r1" data-to="GitHub" data-by="Ann" data-words="Friday, once &quot;the review&quot; lands\.">send <svg[^>]*class="link-arrow"/);
  assert.match(text(drawn({ state: 'sending' })), / · Private · sending…$/);
  assert.doesNotMatch(drawn({ state: 'sending' }), /data-recommend-dismiss/);
  const sent = drawn({ state: 'sent', sent: { at: '2026-12-08T10:07:00Z', url: 'https://github.com/o/r/pull/53#issuecomment-9' } });
  assert.doesNotMatch(sent, /data-recommend-dismiss/);
  assert.match(text(sent), /^Orchestrator Friday, once "the review" lands\. [^·]+ · Sent to GitHub$/);
  assert.doesNotMatch(text(sent), /Private/);
  assert.match(sent, /<a href="https:\/\/github\.com\/o\/r\/pull\/53#issuecomment-9" target="_blank" rel="noopener">Sent to GitHub <svg/);
  const failed = drawn({ state: 'failed' });
  assert.match(text(failed), / · Private · not sent · Retry · skip$/);
  assert.match(failed, /<button type="button" class="link-text" data-recommend-send="r1" data-retry="" data-to="GitHub" data-words="[^"]+">Retry<\/button>/);
  // One cleared, dismissed or replaced was never posted and sends no more.
  const gone = drawn({ state: 'gone' });
  assert.match(text(gone), / · Private · not posted$/);
  assert.doesNotMatch(gone, /data-recommend-(send|dismiss)/);
  assert.doesNotMatch(ui.threadMessages([{ ts: '2026-12-08T10:06:00Z', who: 'claude', text: 'A plain line.' }]), /Private|data-recommend-send/);
});

test("a card's Reply to <source> message reads Action needed linking the message, in a new tab, with no cross beside it", () => {
  const html = ui.actionWords({ key: 'w/A1', action: { kind: 'respond', url, label: 'Reply to Slack message', id: 'r1' } });
  assert.match(html, /^<a class="card-action" href="https:\/\/acme\.slack\.com[^"]+" title="Reply to Slack message" aria-label="Action needed: Reply to Slack message" target="_blank" rel="noopener">Action needed<\/a>$/);
});

test("the owner's Send queues the reply for its Slack thread and the line reads sending; a second Send is refused", async (t) => {
  const site = path.join(home, 'send');
  fs.mkdirSync(path.join(site, 'data', 'threads'), { recursive: true });
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'T', items: 'data/items.json', slug: 't' }));
  fs.writeFileSync(path.join(site, 'data', 'items.json'), JSON.stringify({ items: [{ id: 'A1', title: 'One', lane: 'review', phase: 'ready', created: '2026-12-08T00:00:00Z',
    recommends: [{ id: 'r1', source: 'slack', at: '2026-12-08T10:06:00Z', url, message: 's1', channel: 'D2', thread_ts: '1.1' }] }] }));
  fs.writeFileSync(path.join(site, 'data', 'threads', 't__A1.jsonl'), `${JSON.stringify({ ts: '2026-12-08T10:06:00Z', who: 'claude', text: 'Friday.', recommend: { id: 'r1', source: 'slack', url } })}\n`);
  fs.writeFileSync(path.join(site, 'data', 'owner.json'), '{"items":[]}');
  fs.mkdirSync(path.join(home, '.claude', 'kickflip'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'kickflip', 'slack.json'), '{"on":true}');
  const { base } = await startBoard(t, { site });
  const send = () => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'recommend-send', key: 't/A1', id: 'r1' }) });
  const r = await send();
  assert.equal(r.status, 200, await r.clone().text());
  const queued = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'kickflip', 'slack-queue.json'), 'utf8')).sends;
  assert.deepEqual(queued.map((s) => [s.channel, s.thread_ts, s.text, s.signed]), [['D2', '1.1', 'Friday.', false]]);
  const thread = await (await fetch(`${base}/api/thread?key=t%2FA1`)).json();
  assert.equal((thread.messages || thread).find((m) => m.recommend)?.recommend.state, 'sending');
  const again = await send();
  assert.equal(again.status, 400);
  assert.match((await again.json()).error, /the recommended reply r1 on t\/A1 is already sending/);
});

test("the owner's Don't send takes the recommendation off the card with their line; one already gone is refused", async (t) => {
  const site = path.join(home, 'dismiss');
  fs.mkdirSync(path.join(site, 'data'), { recursive: true });
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'T', items: 'data/items.json', slug: 't' }));
  fs.writeFileSync(path.join(site, 'data', 'items.json'), JSON.stringify({ items: [{ id: 'A1', title: 'One', lane: 'review', phase: 'ready', created: '2026-12-08T00:00:00Z',
    recommends: [{ id: 'r1', source: 'slack', at: '2026-12-08T10:06:00Z', url, message: 's1', channel: 'D2', thread_ts: '1.1' }] }] }));
  fs.writeFileSync(path.join(site, 'data', 'owner.json'), '{"items":[]}');
  const { base } = await startBoard(t, { site });
  const card = async () => (await (await fetch(`${base}/api/board`)).json()).items.find((i) => i.key === 't/A1');
  const dismiss = () => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'recommend-dismiss', key: 't/A1', id: 'r1' }) });
  assert.equal((await card()).action.kind, 'respond');
  const r = await dismiss();
  assert.equal(r.status, 200, await r.clone().text());
  assert.equal((await r.json()).board.items.find((i) => i.key === 't/A1')?.action ?? null, null);
  assert.equal((await card()).action, null);
  const again = await dismiss();
  assert.equal(again.status, 400);
  assert.match((await again.json()).error, /no recommended reply r1 waits on t\/A1/);
  const lines = fs.readFileSync(path.join(site, 'data', 'threads', 't__A1.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(lines.filter((l) => l.command).map((l) => [l.who, l.command, l.text]), [['love', 'recommend-dismissed', 'Dismissed Reply to Slack message']]);
});
