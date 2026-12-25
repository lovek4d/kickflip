import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// docs/adr/2026-11-14-2359-the-orchestrator-offers-a-script-and-the-owner-holds-run.md
const context = vm.createContext({ location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout });
for (const file of ['ui-icon-text.js', 'ui.js','ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-threads.js', 'ui-markdown.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
const ui = context.BoardUI;
const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&(amp|lt|gt|quot|#39);/g, (e) => ENTITIES[e]).replace(/\s+/g, ' ').trim();

const body = ['#!/bin/sh', ...Array.from({ length: 40 }, (_, i) => `echo "line ${i}" && kill <pid>`)].join('\n');
const offer = (script) => ui.threadMessages([{ ts: '2026-11-14T12:00:00Z', who: 'claude', text: 'Stops the stuck builder; my rules refuse kill.', script: { id: 's1', body, sha: 'abc', host: 'mac', user: 'love', ...script } }]);

test('a script offer shows where it runs and every line of the script, escaped, with Run to hold and Decline while it waits', () => {
  const html = offer({ state: 'waiting' });
  assert.match(text(html), /Stops the stuck builder; my rules refuse kill\. ⚠ Runs on mac as love Shell script · 41 lines/);
  assert.ok(text(html).includes(body.replace(/\n/g, ' ')));
  assert.doesNotMatch(html, /<pid>/);
  assert.match(html, /<button type="button" class="script-run resolves" data-script-run="s1" data-sha="abc">.*Hold to run<\/button><button type="button" data-script-decline="s1">Decline<\/button>/);
  assert.match(text(html), /Hold to run Decline Nothing runs until you hold Run\. \d/);
});

test('a script offer reads running with its live log, finished with its output folded, failed in red with its tail, declined or replaced, with no buttons', () => {
  const running = offer({ state: 'running', since: new Date(Date.now() - 3 * 60000).toISOString(), log: 'script-s1.log' });
  assert.match(text(running), /Running on mac… \(3m\) Live output/);
  assert.match(running, /href="log\.html\?file=script-s1\.log"/);

  const finished = offer({ state: 'finished', exit: 0, ms: 3100, output: 'one\ntwo\n', log: 'script-s1.log' });
  assert.match(text(finished), /✓ Finished · exit 0 · 3\.1 s Output · 2 lines one two Full output/);
  assert.match(finished, /<details class="script-fold"><summary>/);

  const output = Array.from({ length: 30 }, (_, i) => `out ${i}`).join('\n') + '\n';
  const failed = offer({ state: 'failed', exit: 137, ms: 600000, timedOut: true, output, log: 'script-s1.log' });
  assert.match(failed, /class="script-offer failed"/);
  assert.match(text(failed), /✕ Failed · exit 137 · 600\.0 s · stopped at its time limit out 10 .* out 29 Full output/);
  assert.doesNotMatch(text(failed), /out 9 /);

  assert.match(text(offer({ state: 'declined' })), /Declined · nothing ran \d/);
  assert.match(text(offer({ state: 'replaced' })), /Replaced by a newer script · nothing ran \d/);
  const closed = offer({ state: 'closed' });
  assert.match(text(closed), /Not run: task closed \d/);
  assert.match(closed, /class="script-status mute">Not run/);
  assert.ok(text(closed).includes(body.replace(/\n/g, ' ')));
  for (const state of ['running', 'finished', 'failed', 'declined', 'replaced', 'closed']) assert.doesNotMatch(offer({ state, exit: 1, output: '' }), /data-script-run|data-script-decline/, state);
});

const at = (i) => new Date(Date.UTC(2026, 10, 14, 12, i)).toISOString();
const opened = { seenAt: null, more: 0, upto: null, from: null };
// A thread of 9 messages whose message `place` holds the script offer; the window opens on the newest 3.
const offerAt = (place, state) => Array.from({ length: 9 }, (_, i) => ({ ts: at(i), who: 'claude', text: `note ${i}`, ...(i === place ? { text: 'Offer text', script: { id: 's1', body, sha: 'abc', host: 'mac', user: 'love', state } } : {}) }));
const hiddenCount = (html) => Number(html.match(/(\d+) previous message/)?.[1] || 0);

test('a waiting script offer inside the window draws in its place, once, with nothing pinned above Show more', () => {
  for (const place of [6, 7, 8]) {
    const html = ui.threadMessages(offerAt(place, 'waiting'), {}, opened);
    assert.equal(html.match(/data-script-run/g).length, 1);
    assert.ok(html.indexOf('thread-more') < html.indexOf('data-script-run'), `place ${place}`);
    if (place > 6) assert.ok(html.indexOf(`note ${place - 1}`) < html.indexOf('Offer text'));
    if (place < 8) assert.ok(html.indexOf('Offer text') < html.indexOf(`note ${place + 1}`));
    assert.equal(hiddenCount(html), 6);
    assert.equal(ui.threadFrom(offerAt(place, 'waiting'), opened), at(6));
  }
});

test('a waiting script offer that Show more would hide pins above it, uncounted, and once declined draws in its place', () => {
  const pending = ui.threadMessages(offerAt(1, 'waiting'), {}, opened);
  assert.ok(pending.indexOf('data-script-run') < pending.indexOf('thread-more'));
  assert.equal(pending.match(/data-script-run/g).length, 1);
  assert.equal(hiddenCount(pending), 5);
  assert.equal(ui.threadFrom(offerAt(1, 'waiting'), opened), at(6));
  const declined = ui.threadMessages(offerAt(1, 'declined'), {}, opened);
  assert.equal(hiddenCount(declined), 6);
  assert.doesNotMatch(declined, /Offer text|data-script-run/);
});

test('a pinned script offer stays above Show more until a tap reaches its place', () => {
  const tapped = { ...opened, more: 1, from: at(6) };
  const short = ui.threadMessages(offerAt(1, 'waiting'), {}, tapped);
  assert.ok(short.indexOf('data-script-run') < short.indexOf('thread-more'));
  assert.equal(hiddenCount(short), 2);
  const reached = ui.threadMessages(offerAt(4, 'waiting'), {}, tapped);
  assert.ok(reached.indexOf('note 3') < reached.indexOf('Offer text') && reached.indexOf('Offer text') < reached.indexOf('note 5'));
});

test('a waiting script offer that is all Show more would hide draws in its place, with no Show more', () => {
  const thread = offerAt(0, 'waiting').slice(0, 4);
  const html = ui.threadMessages(thread, {}, opened);
  assert.doesNotMatch(html, /thread-more/);
  assert.ok(html.indexOf('Offer text') < html.indexOf('note 1'));
  assert.equal(ui.threadFrom(thread, opened), null);
});

test('a script offer run or declined inside the window draws in its place', () => {
  for (const state of ['finished', 'declined']) {
    const html = ui.threadMessages(offerAt(7, state), {}, opened);
    assert.ok(html.indexOf('note 6') < html.indexOf('Offer text') && html.indexOf('Offer text') < html.indexOf('note 8'), state);
  }
});
