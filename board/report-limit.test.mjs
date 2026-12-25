// docs/adr/2026-12-25-0830-a-skill-runs-as-a-reader-and-a-report-that-fits-a-message-shows-in-the-thread.md
// The real board scripts and stylesheet in headless Chrome, at phone and desktop widths: a reader's and a skill's report
// shows whole in the thread at the length a message shows without Show more, and is the one line that opens it past that,
// fitted again as the thread's width changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { threadOf } from './domain.mjs';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const chrome = sharedChrome();
const pub = fileURLToPath(new URL('./public/', import.meta.url));
const SCRIPTS = ['ui-icon-text.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-threads.js', 'ui-markdown.js'];
const at = (m) => `2026-12-25T10:${String(m).padStart(2, '0')}:00.000Z`;
const AGENTS = { reader: ['Claude Opus reader', {}], skill: ['/audit', { brief: { skill: 'audit' } }] };
// A list of n short points, so a report and a message of it are n lines at any width.
const lines = (n) => Array.from({ length: n }, (_, i) => `- line ${i + 1}`).join('\n');
// One paragraph that is a few lines wide and many lines narrow.
const PARAGRAPH = 'The land drops its lock here. '.repeat(24);

const thread = (agent, report) => {
  const [name, more] = AGENTS[agent];
  const line = { ts: at(5), who: name, kind: 'report', run: at(1), text: `${name}'s report`, link: `notes.html?run=${encodeURIComponent(at(1))}&report=1` };
  return threadOf('w/A1', { agents: { 'reader-1': { kind: 'reader', model: 'opus', beside: true, started: at(1), done: at(6), report: 'r.md', ...more } }, reports: { [at(1)]: report }, lines: [line] });
};
const message = (text) => threadOf('w/A1', { lines: [{ ts: at(5), who: 'claude', text }] });
const cases = Object.keys(AGENTS).flatMap((agent) => [['fits', 16], ['over', 17]].map(([name, n]) => ({ id: `${agent}-${name}`, msgs: thread(agent, lines(n)) })));

const fixture = () => `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="${pub}colors.css"><link rel="stylesheet" href="${pub}style.css"></head>
<body class="view-board">${[...cases.map((c) => c.id), 'message-fits', 'message-over', 'narrows'].map((id) => `<div id="${id}"></div>`).join('')}
${SCRIPTS.map((f) => `<script src="${pub}${f}"></script>`).join('')}
<script>(async () => {
  const settle = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(() => r())); };
  const draw = (id, msgs) => BoardUI.setHTML(document.getElementById(id), BoardUI.threadMessages(msgs));
  for (const { id, msgs } of ${JSON.stringify(cases)}) draw(id, msgs);
  draw('message-fits', ${JSON.stringify(message(lines(16)))}); draw('message-over', ${JSON.stringify(message(lines(17)))});
  const narrows = document.getElementById('narrows');
  narrows.style.width = '1000px';
  draw('narrows', ${JSON.stringify(thread('skill', PARAGRAPH))});
  await settle();
  const seen = (el) => { const s = getComputedStyle(el); return s.display !== 'none' && s.visibility !== 'hidden' && el.getBoundingClientRect().height > 0; };
  const state = (id) => { const box = document.getElementById(id).querySelector('.report-line'); const msg = box.querySelector('.msg.other'), link = box.querySelector('.link.report');
    return { whole: seen(msg), who: msg.querySelector('.who').textContent, link: seen(link), words: link.querySelector('a').textContent, high: box.getBoundingClientRect().height, line: link.getBoundingClientRect().height, more: seen(msg.querySelector('.clamp-toggle')) }; };
  const out = Object.fromEntries(${JSON.stringify(cases.map((c) => c.id))}.map((id) => [id, state(id)]));
  out.messages = ['message-fits', 'message-over'].map((id) => seen(document.getElementById(id).querySelector('.clamp-toggle')));
  out.wide = state('narrows');
  narrows.style.width = '240px'; await settle(); out.narrow = state('narrows');
  narrows.style.width = '1000px'; await settle(); out.wideAgain = state('narrows');
  const pre = document.createElement('pre'); pre.id = 'probe'; pre.textContent = JSON.stringify(out); document.body.append(pre);
})()</script></body></html>`;

for (const width of [390, 1280]) {
  test(`at ${width}px a reader's and a skill's report shows whole up to a message's limit, and past it is the line that opens it`, { skip: !chromeInstalled }, async () => {
    const file = path.join(tempDir('report-'), 'page.html');
    fs.writeFileSync(file, fixture());
    const r = await chrome.probe(`file://${file}`, width);
    assert.deepEqual(r.messages, [false, true], 'the limit is where a message takes Show more');
    for (const [agent, [name]] of Object.entries(AGENTS)) {
      const fits = r[`${agent}-fits`];
      assert.deepEqual([fits.whole, fits.link, fits.who, fits.more], [true, false, name, false], `${agent}: whole, under its agent's name`);
      const over = r[`${agent}-over`];
      assert.deepEqual([over.whole, over.link, over.words, over.more], [false, true, `${name}'s report →`, false], `${agent}: the one line`);
      assert.ok(over.high < over.line + 20, `${agent}: the message it hides takes no room: ${over.high} of ${over.line}`);
    }
    assert.deepEqual([r.wide, r.narrow, r.wideAgain].map((s) => [s.whole, s.link]), [[true, false], [false, true], [true, false]], 'fitted again as the width changes');
  });
}

test('a report the board can no longer read is the line that opens it', () => {
  const [line] = threadOf('w/A1', { lines: [{ ts: at(5), who: 'Reader', kind: 'report', run: at(1), text: "Claude Opus reader's report", link: 'notes.html?run=x&report=1' }] });
  assert.equal(line.report, null);
});
