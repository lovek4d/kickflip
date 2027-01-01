// [A reply quotes only past another message, and the quote goes back](../docs/adr/2027-01-01-1410-a-reply-quotes-only-past-another-message-and-the-quote-goes-back.md):
// the rule in the page's own code (public/ui-threads.js), and the quote's taps (public/app-quotes.js) over a stubbed view.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { threadOf } from './domain.mjs';

const read = (file) => fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8');
const context = vm.createContext({ location: { hostname: 'h', host: 'h' }, navigator: { onLine: true }, setTimeout, clearTimeout });
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-threads.js', 'ui-markdown.js']) vm.runInContext(read(file), context);
const ui = context.BoardUI;

const at = (n) => `2020-01-01T10:${String(n).padStart(2, '0')}:00.000Z`;
const said = (n, text, extra) => ({ ts: at(n), who: 'love', kind: 'item-message', text, files: [], eventId: `e${n}`, state: 'answered', reply: null, ...extra });
const replied = (n, text, ...times) => {
  const replies = times.map((t) => ({ md: `To ${text} at ${t}`, at: at(t) }));
  // Taken up as it was sent, so what comes after stands between it and its reply.
  return said(n, text, { state: 'replied', placed: at(n), reply: replies[0], replies });
};
const wrote = (n, text, extra) => ({ ts: at(n), who: 'claude', text, ...extra });
const boardLine = (n, text, extra) => ({ ts: at(n), who: 'claude', kind: 'hub', line: 'related', text, ...extra });
const quotes = (msgs) => ui.withReplies(msgs).filter((m) => m.kind === 'reply').map((m) => m.quote);

test("a new task's link lines between the ask and its reply leave the reply unquoted", () => {
  assert.deepEqual(quotes(threadOf('w/A1', {
    events: [{ id: 'e1', ts: at(1), kind: 'item-message', data: { key: 'w/A1', text: 'Why?' }, reply: { md: 'Because.', at: at(5) } }],
    lines: [boardLine(2, 'Related to T-2'), boardLine(3, 'Created from T-3')],
    messages: /** @type {any} */ ({ messages: { e1: { taken: at(1), read: at(1) } } }),
  })), ['']);
});

test('only another message between them has a reply quote, whoever wrote it, and a line never', () => {
  const lines = [
    wrote(2, 'Reading', { kind: 'status' }),
    { ts: at(3), who: 'claude', kind: 'move', text: 'Moved to In Progress' },
    { ts: at(4), who: 'love', kind: 'command', request: true, mark: 'Blocked', text: 'Blocked' },
  ];
  assert.deepEqual(quotes([replied(1, 'Ask', 5), ...lines]), ['']);
  for (const other of [wrote(3, 'On it.'), said(3, 'Also this'), { ts: at(3), who: 'love', via: 'slack', by: 'Sam', kind: 'item-message', text: 'Me too', eventId: 's1' }]) {
    assert.deepEqual(quotes([replied(1, 'Ask', 5), { ...other, placed: null }]), ['Ask'], other.text);
  }
});

test('a follow-up follows the same rule: the first reply between them is a message, so it quotes', () => {
  assert.deepEqual(quotes([replied(1, 'Ask', 2, 3)]), ['', 'Ask']);
  assert.deepEqual(quotes([replied(1, 'Ask', 2, 6), wrote(4, 'Between')]), ['', 'Ask']);
});

const opened = { seenAt: null, more: 0, upto: null, from: null };
const blockquotes = (html) => [...html.matchAll(/<blockquote class="quote"([^>]*)>([^<]*)/g)].map(([, attrs, text]) => [/data-to="([^"]*)"/.exec(attrs)?.[1], text]);

test('a quote carries the message it goes to, and a tap line it goes to carries its event', () => {
  assert.deepEqual(blockquotes(ui.threadMessages([replied(1, 'Ask', 5), wrote(3, 'Between')])), [['e1', 'Ask']]);
  const tap = replied(1, 'Grill requested', 5);
  assert.match(ui.threadMessages([{ ...tap, request: true, kind: 'grill-more' }, wrote(3, 'Between')]), /<div class="msg status-line request[^>]*data-event="e1"/);
});

test('a reply whose message is behind Show more quotes that message, never the board line above it', () => {
  const msgs = [replied(1, 'Ask', 6), boardLine(2, 'A board line'), wrote(7, 'Two'), wrote(8, 'Three')];
  const html = ui.threadMessages(msgs, {}, { ...opened, seenAt: at(59) });
  assert.match(html, /data-thread-more/);
  assert.deepEqual(blockquotes(html), [['e1', 'Ask']]);
  assert.deepEqual(blockquotes(ui.threadMessages(msgs)), []);
});

// The quote's taps over a stubbed view: a thread whose message is behind Show more until it is tapped.
function quotesView({ reduced = false, selected = '' } = {}) {
  const calls = [];
  const handlers = {};
  let widened = false;
  const node = (name, rect = { top: 100, bottom: 160, left: 10, width: 300, height: 60 }) => ({ name, rect, style: {}, getBoundingClientRect() { return this.rect; } });
  const message = node('message', { top: -700, bottom: -640, left: 10, width: 300, height: 60 });
  const reply = node('reply');
  const back = { ...node('back'), hidden: true, closest: (s) => (s === '.quote-back' ? back : s === '[data-thread]' ? thread : null) };
  const thread = {
    dataset: { thread: 'w/A1' }, rect: { left: 10, width: 300 }, getBoundingClientRect() { return this.rect; },
    append: () => {},
    querySelector: (s) => (s === '.quote-back' ? back : s === '[data-thread-more]' ? (widened ? null : {}) : s.includes('data-event') ? (widened ? message : null) : s.startsWith('[data-line') && !(tucked && !widened) ? reply : null),
  };
  // As a task closed and opened again draws: the newest alone, the rest behind Show more.
  let tucked = false;
  const reopen = () => { widened = false; tucked = true; };
  const replyLine = { dataset: { line: 'reply x' } };
  const quote = { dataset: { to: 'e1' }, closest: (s) => (s === '.quote[data-to]' ? quote : s === '[data-thread]' ? thread : s === '[data-line]' ? replyLine : null), matches: () => true };
  const B = {
    root: {}, $: () => thread,
    on: (target, type, fn) => { handlers[type] = fn; },
    showMore: (key) => { widened = true; calls.push(`more ${key}`); },
    scrollInto: (el, options) => calls.push(['scroll', el.name, options.behavior]),
    highlight: (el, elapsed, cls) => calls.push(['flash', el.name, cls]),
    screen: () => ({ top: 0, bottom: 800 }),
  };
  const page = vm.createContext({ CSS: { escape: (s) => s }, getSelection: () => selected, matchMedia: () => ({ matches: reduced }), document: { createElement: () => back }, innerHeight: 800, Date });
  page.BoardView = { part: (fn) => fn(B) };
  page.window = page;
  vm.runInContext(read('app-quotes.js'), page);
  const click = (target) => handlers.click({ target, preventDefault: () => {} });
  return { calls, handlers, click, quote, back, reply, reopen };
}

test('a tap on a quote shows the message behind Show more, scrolls to it, flashes it and offers the way back', () => {
  const { calls, click, quote, back } = quotesView();
  click(quote);
  assert.deepEqual(calls, ['more w/A1',['scroll', 'message', 'smooth'], ['flash', 'message', 'msg-flash']]);
  assert.equal(back.hidden, false);
  calls.length = 0;
  click(back);
  assert.deepEqual(calls, [['scroll', 'reply', 'smooth'], ['flash', 'reply', 'msg-flash']]);
  assert.equal(back.hidden, true);
});

test('the way back shows a reply that went behind Show more since the jump', () => {
  const { calls, click, quote, back, reopen } = quotesView();
  click(quote);
  reopen();
  calls.length = 0;
  click(back);
  assert.deepEqual(calls, ['more w/A1', ['scroll', 'reply', 'smooth'], ['flash', 'reply', 'msg-flash']]);
});

test('Enter and Space on a quote go too, a link in it or selected words do not, and reduced motion scrolls at once', () => {
  for (const key of ['Enter', ' ']) {
    const { calls, handlers, quote } = quotesView({ reduced: true });
    handlers.keydown({ key, target: quote, preventDefault: () => {} });
    assert.deepEqual(calls[1], ['scroll', 'message', 'auto'], key);
  }
  const link = quotesView();
  link.click({ closest: (s) => (s === 'a' ? {} : link.quote.closest(s)) });
  assert.deepEqual(link.calls, []);
  const picked = quotesView({ selected: 'Why' });
  picked.click(picked.quote);
  assert.deepEqual(picked.calls, []);
});
