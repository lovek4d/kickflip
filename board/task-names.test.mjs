// [Every task name on a page goes through the link seam](../docs/adr/2026-12-18-2103-every-task-name-on-a-page-goes-through-the-link-seam.md):
// each place the board draws stored text is drawn here from a fixture whose every text names tasks that have a ticket
// number now, and fails while an old id still shows in what it reads, its tooltips and its aria labels among them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { fixedDate } from '../shared/fixed-clock.mjs';

const NOW = new Date(2026, 10, 13, 12).getTime();
const AT = new Date(NOW - 5 * 60_000).toISOString();
const pub = (file) => new URL(`./public/${file}`, import.meta.url);
const context = vm.createContext({ Date: fixedDate(() => NOW), location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443', protocol: 'https:' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
// The ui-*.js files in the order the board page loads them.
const PAGE = fs.readFileSync(pub('app.html'), 'utf8');
const SCRIPTS = [...PAGE.matchAll(/src="\/_hub\/app\/([\w-]+\.js)"/g)].map((m) => m[1]);
for (const file of SCRIPTS.filter((f) => /^(ui|ui-.*|draft-box)\.js$/.test(f))) vm.runInContext(fs.readFileSync(pub(file), 'utf8'), context);
const ui = context.BoardUI;

// w/T-1 is live with ticket #101, w/T-3 live with #103, and w/T-9 archived with #109; every text below names all three.
const ITEMS = [
  { key: 'w/T-1', file: 'w', id: 'T-1', ref: '#101', kind: 'work', lane: 'progress', title: 'feat: one', repo: 'o/r' },
  { key: 'w/T-2', file: 'w', id: 'T-2', ref: '#102', kind: 'work', lane: 'todo', title: 'feat: two', repo: 'o/r' },
  { key: 'w/T-3', file: 'w', id: 'T-3', ref: '#103', kind: 'work', lane: 'review', title: 'feat: three', repo: 'o/r' },
];
const links = ui.linkContext(ITEMS, 'w/T-2', { offBoard: { 'w/T-9': '#109' } });
const SAYS = 'Once T-1 and w/T-3 land, as T-9 did';

const ATTRS = /\b(?:title|aria-label|placeholder|data-tip)="([^"]*)"/g;
// What a reader or a screen reader gets: the text between tags, then each tooltip and label, but for a link's own
// "was T-1".
const readable = (html) => [html.replace(/<[^>]*>/g, ' '), ...[...html.matchAll(ATTRS)].map((m) => m[1]).filter((t) => !/^was T-\d+$/.test(t))].join('\n');
const visible = (html) => html.replace(/<[^>]*>/g, '');
function named(place, html) {
  assert.doesNotMatch(readable(html), /\bT-(?:1|3|9)\b/, `${place} shows an old id`);
  for (const ref of ['#101', '#103', '#109']) assert.ok(readable(html).includes(ref), `${place} names ${ref}: ${readable(html)}`);
}

const card = (over) => ({ ...ITEMS[1], title: SAYS, laneSince: AT, footer: [], ...over });
const CARDS = {
  'its Next line': { next: SAYS },
  'its owed action, with its step and check': { action: { kind: 'owner-step', label: SAYS, url: 'https://x.test/', check: { words: SAYS } } },
  'a close action and its step': { action: { kind: 'close', label: SAYS, step: SAYS, url: 'https://x.test/' } },
  "an owner step's broken check": { action: { kind: 'owner-step', label: SAYS, url: 'https://x.test/', check: { broken: SAYS } } },
  'a pause': { footer: [{ kind: 'pause', paused: true, words: SAYS }] },
  'a pausing build': { footer: [{ kind: 'pause', paused: false, words: SAYS }] },
  'who filed a Triaging task': { phase: 'triaging', ask: { by: SAYS } },
  'a stale word': { footer: [{ kind: 'stale', words: SAYS }] },
  'a block and its condition': { footer: [{ kind: 'blocked', lead: 'blocked by ', deps: [{ key: 'w/T-1', ref: '#101', lane: 'progress' }], tail: SAYS }] },
  'a host hold': { busyHold: { words: SAYS, since: AT } },
  'a planner': { planning: SAYS, planningSince: AT },
  'a land under way': { landLine: { tone: 'live', words: SAYS, since: AT } },
  'a held land': { landLine: { tone: 'quiet', words: SAYS, since: AT } },
  'a land fault': { landLine: { tone: 'danger', words: SAYS, since: AT } },
  'a failed rebase': { waits: [{ kind: 'reply', since: AT }], rebaseFailed: SAYS, rebaseFailedAt: AT },
  'a builder': { lane: 'progress', builder: { words: SAYS, at: AT, phase: 'building' } },
  'a failed builder': { lane: 'progress', builder: { words: SAYS, at: AT, phase: 'building', failed: true } },
  'a refusal': { refusal: SAYS, refusedAt: AT },
  'a stopped land': { landStopped: { words: SAYS, at: AT } },
  'a failed release': { release: { state: 'failed', version: '1.2.0', failure: SAYS, since: AT } },
};
for (const [place, over] of Object.entries(CARDS)) {
  test(`a card names a task by its number now, in its title and in ${place}`, () => {
    named(place, ui.workLines(card(over), { links }));
    // The title alone names each once; a place that dropped its words would pass on the title's.
    const withoutTitle = ui.workLines(card({ ...over, title: 'feat: two' }), { links });
    named(place, withoutTitle);
  });
}

test("a Triaging task another board handed over names that board's task as written, never this board's of the same id", () => {
  const html = ui.workLines(card({ title: 'feat: two', phase: 'triaging', ask: { by: "/shop's orchestrator", from: { words: '/shop · T-1', link: '/shop/' } } }), { links });
  assert.match(html, /<span class="card-from">From \/shop · T-1<\/span>/);
});

test("a card's name in its title, its status line and its footer ends with the lane ring, and a title holds no link", () => {
  const html = ui.workLines(card({ lane: 'progress', builder: { words: SAYS, at: AT, phase: 'building' } }), { links });
  const title = /<div class="line1 title">(.*?)<\/div>/s.exec(html)[1];
  assert.match(title, /<span class="task-ref" data-task="w%2FT-1">#101<span class="status link-lane progress"><\/span><\/span>/);
  assert.match(title, /<span class="task-ref" data-task="w%2FT-9">#109<span class="status link-lane done"><\/span><\/span>/);
  assert.doesNotMatch(title, /<a [^>]*selectedCard=w%2FT-1/, 'a tap on the title opens the card');
});

test("the open card's condition chip, Merge's tooltip, and each search's hits name a task by its number now", () => {
  named('the condition chip', ui.blockedRow(card({ condition: SAYS }), undefined, links));
  named('a blocked Merge', ui.mergeButton(card({ mergeBlocked: SAYS }), links));
  named('Merge anyway', ui.mergeButton(card({ mergeAnyway: SAYS, action: { kind: 'merge' } }), links));
  const other = [{ ...ITEMS[0], title: SAYS }];
  const html = (hits) => hits.hits.map((h) => h.html).join('');
  named('the Related to search', html(ui.linkHits(card({}), other, 'once', links)));
  named('the Blocked by search', html(ui.blockHits(card({}), other, 'once', null, links)));
});

test('a search by the number a title shows finds it and marks the number, and one by the old id it is stored with still finds it', () => {
  const titled = { ...ITEMS[0], title: 'After T-9 lands' };
  const pr = { number: 4, title: 'After T-9 lands', author: 'Quinn', url: 'https://github.com/o/r/pull/4', touches: [], at: AT, state: 'needs' };
  const draws = {
    'the Related to search': (typed) => ui.linkHits(card({}), [titled], typed, links).hits.map((h) => h.html).join(''),
    'the Blocked by search': (typed) => ui.blockHits(card({}), [titled], typed, () => ({ error: 'none' }), links).hits.map((h) => h.html).join(''),
    'an incoming PR': (typed) => ui.reviewLane({ shown: true, cards: [pr], earlier: [] }, { words: ui.searchWords(typed), links }).split('<div class="list">')[1],
    'an earlier PR': (typed) => ui.reviewLane({ shown: true, cards: [], earlier: [pr] }, { words: ui.searchWords(typed), links }).split('<div class="fold-list">')[1] || '',
    'a New ask': (typed) => ui.newStrip([{ id: 'e1', text: 'After T-9 lands', sent: AT, ask: { state: 'waiting', askedAt: AT } }], { words: ui.searchWords(typed), links }).split('<div class="list">')[1],
  };
  for (const [place, draw] of Object.entries(draws)) {
    assert.match(draw('#109'), /<mark>#109<\/mark>/, `${place} marks the number it shows`);
    assert.match(draw('t-9'), /#109/, `${place} is found by the old id`);
    assert.doesNotMatch(draw('#108'), /#109/, `${place} is not found by another number`);
  }
});

const option = (over = {}) => ({ id: 'A', label: SAYS, description: SAYS, ...over });
const question = (over) => ({ id: 'q1', question: SAYS, context: SAYS, source: SAYS, askedBy: 'T-1, w/T-3 and T-9 planner', options: [option(), option({ id: 'B' })], answers: [], state: 'open', ...over });
const ANSWER = { ts: AT, choice: 'A', note: SAYS, reply: { md: SAYS }, replies: [{ md: SAYS, at: AT }] };
const QUESTIONS = {
  'an open question': question({}),
  'one answered before': question({ answers: [ANSWER] }),
  'one whose options are drawn': question({ options: [option({ diagram: [[{ text: SAYS }], [{ text: SAYS }]], practice: [SAYS] }), option({ id: 'B', diagram: [[{ text: SAYS }]] })] }),
  'one with a suggested option': question({ suggested: { option: 'A', reason: SAYS } }),
  'a sent one': question({ answers: [ANSWER], state: 'answered' }),
  'a resolved one': question({ answers: [ANSWER], state: 'resolved', resolved: SAYS, resolved_at: AT, resolvedBy: 'T-1, w/T-3 and T-9 builder' }),
};
for (const [place, q] of Object.entries(QUESTIONS)) {
  test(`${place} names a task by its number now, its options' labels among them`, () => {
    const html = ui.questionCard(q, { n: 1, links });
    named(place, html);
    const labels = html.split('<span class="lbl">').slice(1).map((rest) => rest.split(/<div class="(?:det|suggested-why)"/)[0]);
    assert.equal(labels.length, 2);
    for (const label of labels) {
      named("an option's label", label);
      assert.doesNotMatch(label, /<a /, 'the label picks its option, so it holds no link');
      assert.match(label, /status link-lane progress/);
    }
  });
}

const say = (over) => ({ ts: AT, who: 'claude', text: SAYS, ...over });
const THREAD = {
  'a message': say({}),
  "the owner's message": say({ who: 'love', eventId: 'e1', state: 'replied', replies: [{ md: SAYS, at: AT }], reply: { md: SAYS } }),
  'a message with a note': say({ note: SAYS }),
  "a builder's ask": say({ kind: 'builder-ask' }),
  'the answer to a builder': say({ kind: 'builder-answer' }),
  "an external session's message": say({ who: 'external', by: 'T-1, w/T-3 and T-9 session' }),
  'a board line': say({ kind: 'hub' }),
  'a fault line': say({ kind: 'hub', detail: 'exit 1' }),
  'a board line with a link': say({ kind: 'hub', link: 'https://x.test/' }),
  "a ticket line's words": say({ kind: 'hub', ticket: { id: 'ENG-4', url: 'https://linear.app/o/issue/ENG-4' }, text: `Created ENG-4. ${SAYS}` }),
  'a questions line': say({ kind: 'hub', line: 'questions-added', link: 'questions.html#q1', questions: ['q1'] }),
  'a line naming a card': say({ kind: 'hub', card: 'w/T-1', ref: '#101', words: SAYS, after: ` · ${SAYS}` }),
  'a move': say({ kind: 'move' }),
  'a request': say({ request: true }),
  'a request naming a card': say({ request: true, card: 'w/T-1', ref: '#101', words: SAYS }),
  'a visual': say({ kind: 'visual', link: 'visuals/T-2/flow.html' }),
  'a shown prototype': say({ kind: 'prototype', link: 'prototype-menu.html' }),
  'a status line': say({ kind: 'status' }),
  'a denial': say({ kind: 'status', fault: true, detail: 'rm' }),
  'an agent line': say({ kind: 'agent' }),
  "a builder's judgment calls": say({ kind: 'calls', calls: [SAYS], verified: { at: AT, note: SAYS } }),
  "a reader's report": say({ kind: 'report', link: 'notes.html?run=r1&report=1' }),
  "a past reviewer's findings": say({ kind: 'reviewer', findings: [{ severity: 'high', text: SAYS }] }),
  'who acted on a line': say({ kind: 'move', text: 'Moved to Todo', actedBy: 'T-1, w/T-3 and T-9 lander' }),
};
for (const [place, line] of Object.entries(THREAD)) {
  test(`a thread names a task by its number now in ${place}`, () => named(place, ui.threadMessages([line], links)));
}
test('every kind of system line is in the thread fixture', () => {
  const kinds = new Set(Object.values(THREAD).map((m) => (m.request ? 'command' : m.kind)));
  for (const kind of ui.SYSTEM_KINDS.filter((k) => k !== 'ask-link')) assert.ok(kinds.has(kind), kind);
});

test("a run's row names a task by its number now, and so does its Activity", () => {
  const run = (over) => say({ kind: 'agent', run: 'r1', agent: SAYS, ...over });
  named("a run's agent", ui.threadMessages([run({})], links));
  named("a resumed run's why", ui.threadMessages([run({ section: AT, resume: { why: SAYS } })], links));
  const activity = ui.runActivity([{ at: AT, text: SAYS }, { at: AT, lane: 'a', start: SAYS }, { at: AT, lane: 'a', end: 'done', tokens: 1, tools: 1, ms: 1, text: SAYS }], [{ lane: 'a', state: 'done', description: SAYS }], { links });
  for (const step of activity.steps.split('</p>').filter((s) => /Once|act-text/.test(s))) named('a step', step);
  named("a subagent's chip", activity.chips);
});

test('the New strip, the Auto Review lane and the waits sheet name a task by its number now', () => {
  const strip = ui.newStrip([{ id: 'e1', text: SAYS, sent: AT, ask: { state: 'waiting', askedAt: AT } }], { links });
  named('a New ask', strip);
  const pr = { number: 4, title: SAYS, author: 'Quinn', url: 'https://github.com/o/r/pull/4', touches: [], at: AT, text: SAYS, failure: SAYS, state: 'needs' };
  named('an incoming PR', ui.reviewLane({ shown: true, cards: [pr], earlier: [] }, { links }));
  named('an earlier PR', ui.reviewLane({ shown: true, cards: [], earlier: [{ ...pr, state: 'posted' }] }, { links }));
  const wait = { key: 'w/T-2', ref: '#102', kind: 'reply', since: AT, tone: 'orange' };
  named('a wait', ui.waitsList([{ ...wait, title: SAYS }], ITEMS, { links: () => links, now: NOW }));
  named('a PR comment', ui.waitsList([{ ...wait, kind: 'pr-comment', who: 'Quinn', words: SAYS, url: 'https://x.test/' }], ITEMS, { links: () => links, now: NOW }));
});

test('refText draws a name with no link, its key on the span, and refWords draws it as plain words', () => {
  assert.equal(ui.refText('See T-1 & ENG-4', links), 'See <span class="task-ref" data-task="w%2FT-1">#101<span class="status link-lane progress"></span></span> &amp; ENG-4');
  assert.equal(ui.refWords('See T-1 & w/T-9, o/r#5', links), 'See #101 & #109, o/r#5');
  assert.equal(ui.refText('https://x.test/a and #7', links), 'https://x.test/a and #7', 'a page is its text');
  assert.equal(visible(ui.linkText(SAYS, links)), ui.refWords(SAYS, links), 'all three forms read the same names');
  assert.equal(visible(ui.refText(SAYS, links)), ui.refWords(SAYS, links));
  assert.equal(ui.refText(undefined, links), '');
});

test("an archived card's id from another board file stays as written, and its whole key reads as its number", () => {
  const other = ui.linkContext([...ITEMS, { key: 'v/B-1', file: 'v', id: 'B-1', ref: 'B-1', kind: 'work', lane: 'todo' }], 'v/B-1', { offBoard: { 'w/T-9': '#109', 'v/T-9': '#209' } });
  assert.equal(ui.refWords('T-9, w/T-9 and v/T-9', other), '#209, #109 and #209');
  const live = ui.linkContext(ITEMS, 'w/T-2', { offBoard: { 'w/T-1': '#9' } });
  assert.equal(ui.refWords('T-1', live), '#101', 'a card on the board is read from the board');
});

// [The board sends every archived task's name](../docs/adr/2026-12-24-2328-the-board-sends-every-archived-tasks-name.md)
test('a text links as it did when the archived cards no text names are sent too', () => {
  const rest = Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [`w/T-${i + 200}`, `#${i + 5000}`]));
  const whole = ui.linkContext(ITEMS, 'w/T-2', { offBoard: { ...rest, 'w/T-9': '#109' } });
  for (const text of [SAYS, 'T-10 and w/T-99, #5000, o/r#5001 and ENG-4', 'T-300x and https://x.test/T-300']) assert.equal(ui.linkText(text, whole), ui.linkText(text, links));
});

test('a name with no link is watched as a link is: its ring follows the card, and so does a number it gets later', () => {
  const keys = ui.ringKeys(ui.refText(SAYS, links) + ui.linkText('T-1', links));
  assert.deepEqual([...keys], ['w/T-1', 'w/T-3', 'w/T-9']);
  const moved = (over) => ui.linkContext([{ ...ITEMS[0], ...over }, ITEMS[1], ITEMS[2]], 'w/T-2', { offBoard: { 'w/T-9': '#109' } });
  assert.equal(ui.ringLanes(keys, moved({})), ui.ringLanes(keys, links));
  assert.notEqual(ui.ringLanes(keys, moved({ lane: 'review' })), ui.ringLanes(keys, links));
  assert.notEqual(ui.ringLanes(keys, moved({ ref: '#110' })), ui.ringLanes(keys, links));
});

test('a live line recounts only the words after its last name, so each name keeps its ring', () => {
  const html = ui.countedText('', 'landing T-1 behind w/T-3 now', AT, links, '');
  assert.match(html, /data-word=" now"/);
  assert.equal(visible(html), 'landing #101 behind #103 now (5m)');
  const name = { nodeType: 1 };
  const el = { dataset: { since: AT, word: ' now' }, childNodes: [{ nodeType: 3 }, name, { nodeType: 3 }], replaceChildren(...kids) { this.childNodes = kids; } };
  const [before] = el.childNodes;
  ui.recount({ querySelectorAll: () => [el] }, NOW + 60_000);
  assert.deepEqual(el.childNodes, [before, name, ' now (6m)']);
});

// A field of stored prose drawn by esc or escText shows a task by the id it was written with. Each line the board page's
// files draw that way is one of these, whose words name no task of this board.
const PLAIN = {
  'app.js': ["esc(d.title)"],
  'app-pane.js': ["esc(d.title || '')"],
  'app-reader.js': ["esc(answer.error || 'Could not load this log.')", 'esc(answer.text)', "esc(answer.error || 'Could not load this run.')"],
  'ui.js': ["esc(p.error || 'Upload failed')"],
  // A refused blocker.
  'ui-card-links.js': ['esc(answer.error)'],
  // A pick's chip, the other board's task or session an ask came from, already named, and the hub page's routed asks.
  'ui-cards.js': ['esc(c.label)', 'esc(ask.from.words)', 'esc(from.words)', 'esc(p.reason)', 'esc(a.text)', 'esc(to.title)'],
  'ui-header.js': ['esc(show.words)'],
  'ui-hub.js': null,
  // A kept prototype's page title, which names the design, not a task, and can hold no link.
  'ui-prototype.js': ['esc(`${pack.title} · prototype`)', 'esc(`${pack.title} · stage`)'],
  // And a shown prototype's title in the viewer's sheet of pages, which names the design, not a task.
  'ui-questions.js': ['esc(sending.request.said)', 'esc(p.title)'],
  'ui-sidebar.js': null,
  // A fault's output, a failed land's or check's in a run's notes, and the words a recommended reply would send, each as
  // written.
  'ui-threads.js': ['esc(e.text)', 'esc(m.detail)', 'esc(m.text)'],
  // Git's own refusal of a pull.
  'ui-try.js': ['esc(pull.error)'],
};
const PROSE = /\besc(?:Text)?\([^()]*\.(?:title|text|question|label|words|why|note|reason|context|resolution|resolved|said|description|next|source|condition|detail|error|refusal|planning|failure|step|target|summary)\b[^()]*\)/g;
// The files whose words are the hub page's and the hub's list of sites.
const OTHER = Object.keys(PLAIN).filter((f) => PLAIN[f] === null);
test('a place that draws stored prose past the seam fails here: it takes linkText, refText or refWords', () => {
  const files = SCRIPTS.filter((f) => /^(ui|app)(-[\w-]+)?\.js$/.test(f) && !OTHER.includes(f));
  for (const file of files) {
    const found = [...new Set(fs.readFileSync(pub(file), 'utf8').match(PROSE) || [])].sort();
    assert.deepEqual(found, [...(PLAIN[file] || [])].sort(), `${file}: draw it through the seam, or name it above with why its words name no task`);
  }
});
