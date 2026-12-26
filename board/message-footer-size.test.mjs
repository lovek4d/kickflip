// [A message's footer is one font size](../docs/adr/2026-12-24-0345-a-messages-footer-is-one-font-size.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { boardCss } from './board-css.mjs';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const context = vm.createContext({ Date, location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'draft-box.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-threads.js', 'ui-markdown.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;

const AT = '2026-10-24T00:00:00.000Z';
const owner = (n, more) => ({ ts: AT, who: 'love', via: 'site', kind: 'item-message', text: `Message ${n}`, eventId: `e${n}`, reply: null, state: 'waiting', ...more });
const unsent = (n, state) => owner(n, { state, eventId: undefined, sendId: `s${n}` });
const recommend = (n, state) => owner(n, { via: 'slack', by: 'Sam', recommend: { id: `r${n}`, state, source: 'slack', sent: { url: 'https://example.com' } } });
const MESSAGES = [
  unsent(1, 'sending'), unsent(2, 'retrying'), { ...unsent(3, 'refused'), why: 'It moved on' },
  owner(4, { state: 'starting' }), owner(5), owner(6, { state: 'working', since: AT }),
  owner(7, { status: 'answers submitted', moved: true, edited: true, byRun: true, actedBy: 'T-12 lander' }),
  recommend(8, 'open'), recommend(9, 'sending'), recommend(10, 'sent'), recommend(11, 'failed'), recommend(12, 'gone'), recommend(13, 'unsure'),
  { ts: AT, who: 'claude', text: 'On it.', keptAt: AT },
  { ts: AT, who: 'claude', kind: 'reply', outside: 'slack', to: 'Sam', reply: { text: 'Yes.', posted: { source: 'slack', at: AT, link: 'https://example.com' } } },
];
const BARE_TAP = { ts: AT, who: 'love', kind: 'item-message', request: true, text: 'Start', eventId: 'e99', state: 'working', since: AT };

const chrome = sharedChrome();
for (const width of [390, 1280]) {
  test(`at ${width}px every word in a message's footer is the footer's size`, { skip: !chromeInstalled }, async () => {
    const file = path.join(tempDir('footer-size-'), 'page.html');
    fs.writeFileSync(file, `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${boardCss}</style></head><body>
<div class="thread">${ui.threadMessages([...MESSAGES, BARE_TAP])}</div>
<script>{ const size = (el) => getComputedStyle(el).fontSize; const probe = document.createElement('pre'); probe.id = 'probe';
const feet = [...document.querySelectorAll('.msg-foot')]; const tap = document.querySelector('.status-line .thinking');
probe.textContent = JSON.stringify({ words: feet.map((f) => f.textContent).join(' '), feet: [...new Set(feet.map(size))], tap: [size(tap), size(tap.closest('.status-line'))],
odd: feet.flatMap((f) => [...f.querySelectorAll('*')].filter((el) => size(el) !== size(f)).map((el) => el.tagName + '.' + el.getAttribute('class') + ' ' + size(el) + ' ' + el.textContent)) }); document.body.append(probe); }</script></body></html>`);
    const got = await chrome.probe(`file://${file}`, width);
    for (const word of ['sending…', 'retrying…', 'refused: It moved on','waking up', 'waiting…', 'thinking…', 'answers submitted', 'Moved', 'Edited', 'by T-12 lander', 'send', 'skip', 'Sent to Slack', 'not sent', 'may have been sent', 'not posted', 'Posted to Slack', 'to Sam']) {
      assert.ok(got.words.includes(word), `a footer reads ${word}`);
    }
    assert.deepEqual(got.feet, ['11px']);
    assert.deepEqual(got.odd, []);
    assert.deepEqual(got.tap, ['12px', '12px'], "a bare tap's status line is one size too");
  });
}
