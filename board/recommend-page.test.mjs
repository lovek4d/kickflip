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

test("a recommended reply is the orchestrator's line, private and not posted, with Copy of its words and Open message", () => {
  const html = ui.threadMessages([{ ts: '2026-12-08T10:06:00Z', who: 'claude', text: 'Friday, once "the review" lands.', recommend: { id: 'r1', source: 'slack', url } }]);
  assert.match(text(html), /^Orchestrator Friday, once "the review" lands\. Copy Open message .* · Private · not posted$/);
  assert.match(html, /data-copy-recommend="Friday, once &quot;the review&quot; lands\."/);
  assert.match(html, new RegExp(`<a class="btn quiet" href="${url.replace(/[?&]/g, (c) => (c === '&' ? '&amp;' : '\\?'))}" target="_blank" rel="noopener">Open message</a>`));
  assert.doesNotMatch(ui.threadMessages([{ ts: '2026-12-08T10:06:00Z', who: 'claude', text: 'A plain line.' }]), /Private|data-copy-recommend|Open message/);
});

test("a card's Reply to <source> message reads Action needed linking the message, in a new tab, with Dismiss beside it", () => {
  const html = ui.actionWords({ key: 'w/A1', action: { kind: 'respond', url, label: 'Reply to Slack message', id: 'r1' } });
  assert.match(html, /<a class="card-action" href="https:\/\/acme\.slack\.com[^"]+" title="Reply to Slack message" aria-label="Action needed: Reply to Slack message" target="_blank" rel="noopener">Action needed<\/a>/);
  assert.match(html, /<button type="button" class="ghost icon card-dismiss" data-recommend-dismiss="r1" data-key="w\/A1" aria-label="Dismiss Reply to Slack message" title="Dismiss">/);
  assert.doesNotMatch(ui.actionWords({ key: 'w/A1', action: { kind: 'script', url: '#x', label: 'Run or decline the script' } }), /data-recommend-dismiss/);
});

test("the owner's Dismiss takes the recommendation off the card with their line; one already gone is refused", async (t) => {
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
