// docs/adr/2026-11-16-0700-a-moments-rule-lives-in-its-waits-next-text.md: what the orchestrator does at a moment lives in
// that moment's wait, the Next its waits line prints, not in SKILL.md: these are the rules SKILL.md handed over.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard, orchestratorWaits } from './domain.mjs';

const at = (minute) => `2026-11-16T10:${String(minute).padStart(2, '0')}:00.000Z`;
const waits = ({ items, agents = {}, events = [], threads = {}, owner = {} } = {}) => orchestratorWaits(buildBoard({ now: Date.parse(at(59)), owner, events, threads,
  working: {}, files: [{ slug: 'w', agents, itemFile: { internal: true, items } }] }));
const card = (item = {}) => ({ id: 'A1', title: 'feat(board): one', created: at(0), lane: 'todo', ...item });
const wait = (kind, snapshot) => {
  const found = waits(snapshot).filter((w) => w.kind === kind);
  assert.equal(found.length, 1, kind);
  return found[0].next;
};

test("a staged task's wait lists the checks against the whole board, and asks for its size with ready", () => {
  const next = wait('staging', { items: [card({ phase: 'staging', staged_at: at(1) })] });
  assert.match(next, /^Judge the staged task against the whole board, not only its own notes: read its notes and thread;/);
  assert.match(next, /check that no open or merged task already covers it or overlaps its files, that no open, unstarted task is the same feature \(merge them with item replace\), that the tasks it depends on or that should land first are linked \(item set --blocked-by\), that a related task's settled answers don't contradict it, that its size and model fit what its notes now ask, and that nothing it asks is left as a question for the owner/);
  assert.match(next, /item set --phase ready --size <small\|large> --text "<what you checked>"/);
  assert.match(next, /for one whose block ended, read its answered questions against what landed and answer a stale one again with question settle <id> --note;/);
});

// docs/adr/2026-11-17-0543-a-quick-ask-is-triaged-into-staging.md
test("a Start ask's intake wait asks for the same checks a staged task gets before ready, and to check its related cards, not hunt", () => {
  const next = wait('intake', {
    events: [{ id: 'a1', ts: at(1), kind: 'ask', data: { text: 'Fix the header jumping on scroll', quick: true }, reply: null }],
    items: [card({ id: 'T-1', title: 'Fix the header jumping on scroll', from_ask: 'a1', go_ahead: { by: 'tap', at: at(1) } }), card({ id: 'T-2', title: 'feat(board): the header stays pinned on scroll', phase: 'discussing' })],
  });
  assert.match(next, /the owner tapped Start, so item triage w\/T-1 .* stages it, taking no --phase\. On a board whose repo isn't kickflip's own, [^.]* takes --no-ticket\. Then judge it as any staged task: item notes, then the checks a staged task gets \(check that no open or merged task already covers it .*\), then item set w\/T-1 --phase ready --text "<what you checked>" at any size/);
  assert.match(next, /Likely related \(check them, don't hunt\): w\/T-2 /);
});

test("a builder's ask names the answer and defer commands with its id, and never the owner", () => {
  const ask = { ts: at(5), who: 'Claude Opus builder', kind: 'builder-ask', ask: 'ask1', agent: 'main', text: 'Which file?' };
  const next = wait('ask', { items: [card({ lane: 'progress' })], agents: { A1: { main: { kind: 'claude', started: at(1) } } }, threads: { 'w/A1': [ask] } });
  assert.match(next, /^Answer the builder's ask: Which file\?: builder answer w\/A1 ask1 --text "<answer>" --summary "<100 characters or fewer>" from the task's notes, thread and the owner's words, or builder defer w\/A1 ask1 --text "<what to carry on with>" --summary "<100 characters or fewer>" when you aren't confident or the owner's opinion is wanted; never ask the owner mid-build$/);
});

test("a hand-back's calls wait says how to check, send back and verify them", () => {
  const handed = { A1: { main: { kind: 'claude', started: at(1), done: at(5), handed_back: at(5), calls: [{ at: at(3), text: 'x' }] } } };
  const next = wait('calls', { items: [card({ lane: 'progress', next: "Verify the builder's judgment calls" })], agents: handed });
  assert.match(next, /^Verify the builder's judgment calls: read each with builder calls w\/A1 against the task's notes, the owner's words and the other tasks;/);
  assert.match(next, /builder resume w\/A1 --text "<what to change>" --summary "<100 characters or fewer>"/);
  assert.match(next, /to the owner as a question on the task/);
  assert.match(next, /then builder verified w\/A1 --note "<what you checked>"; never redo it yourself or with an Agent$/);
});

test("the owner's word last on a card waits to be answered in the thread or acted on", () => {
  const said = { id: 'm5', ts: at(5), kind: 'item-message', data: { key: 'w/A1', text: 'One more thing' }, reply: null };
  const next = wait('reply', { items: [card({ phase: 'discussing', waits_on_owner: { on: 'implement', at: at(2), phase: 'discussing', lane: 'todo' } })], events: [said] });
  assert.equal(next, "Act on the owner's reply: answer it in the thread, or act and let the action's line answer it");
});

test("a blocker closed without landing says a thread line ends its wait, and a block's check says how to clear the text and how to look again", () => {
  assert.equal(wait('unblocked', { items: [card({ lane: 'review', unblocked_at: at(5), unblock_check: '#9' })] }),
    '#9 closed without landing, which this task waited on: check it still applies, then carry on, change its notes or blockers, or close it; a thread line ends the wait');
  assert.equal(wait('block-check', { items: [card({ blocked_until: 'the API ships', block_due_at: at(5) })] }),
    'Check what it is blocked on: "the API ships". If that holds, item set w/A1 --blocked-until ""; if not yet, say when to look again with --look <3h, 2d or a time>, or what it waits for with --blocked-by; if only the owner can judge it, say so in its thread and set the next look');
});

test("a refused build's wait says to fix it and start it, or say why it waits", () => {
  const refused = { 'w/A1': [{ ts: at(5), who: 'claude', kind: 'hub', line: 'build-refused', text: "Couldn't start: no repo" }] };
  assert.equal(wait('refused', { items: [card({ phase: 'ready' })], threads: refused }), "Couldn't start: no repo: fix what refused the build and start it, or say on the task why it waits");
});

test('a prototype brief wait says each prototype, and each owner request, is one of its own and one design, unless the owner asked for several', () => {
  const next = wait('brief', { items: [card({ phase: 'discussing', briefs: [{ kind: 'prototype', at: at(5), ask: { text: 'Show me' } }] })] });
  assert.match(next, /; name each prototype to draw on its own, and each owner request the task owes \(a Prototype tap\) as one of its own; each is one design, so ask for several only when the owner asked for variants or a comparison, or it is a plain A or B, and for a tap on a question say which of its options to draw$/);
});

// docs/adr/2026-12-04-2330-what-only-the-skill-carried-moves-into-its-moments-words.md: the words only SKILL.md held
// are said by the wait whose moment they are.
test("a routed ask's intake wait says to pass it on down the Router's ranking when it isn't this board's", () => {
  const routed = { reason: 'checkout is the shop', via: 'hub', by: 'love', at: at(1), id: 'r1', next: [{ route: 'hub', reason: 'the hub next' }] };
  const next = wait('intake', {
    events: [{ id: 'a1', ts: at(1), kind: 'ask', data: { text: 'Fix the basket', routed }, reply: null }],
    items: [card({ id: 'T-1', title: 'Fix the basket', from_ask: 'a1' })],
  });
  assert.match(next, /^The hub's Router filed it here: when it isn't this board's, don't triage it; pass it on with ask move a1 --next "<why, 100 characters or fewer>"\. Triage/);
  const plain = wait('intake', { events: [{ id: 'a1', ts: at(1), kind: 'ask', data: { text: 'Fix the basket' }, reply: null }], items: [card({ id: 'T-1', title: 'Fix the basket', from_ask: 'a1' })] });
  assert.doesNotMatch(plain, /ask move/);
});

test("a posted report's run wait says a task whose work is the read ends on its questions and Done, never Start", () => {
  // The run waits begin at RUN_WAITS_FROM (domain.mjs), after this file's day.
  const late = (minute) => at(minute).replace('2026-11-16', '2026-12-08');
  const next = wait('run', { items: [card({ phase: 'discussing' })], agents: { A1: { main: { kind: 'reader', model: 'opus', started: late(4), done: late(8), report: 'w__A1-1.report.md' } } } });
  assert.match(next, /^Read the Claude Opus reader's report, data\/run-notes\/w__A1-1\.report\.md: fold what matters into the notes, .*A task whose work is the read builds nothing: ask one question per finding worth fixing \(File as a task or Skip\), file each pick unless an unstarted task about the same thing takes it, and end on thread w\/A1 --close, never --implement$/);
});

test("the owner's word on a building task says its builder never sees it until relayed with --quote", () => {
  const said = { id: 'm5', ts: at(5), kind: 'item-message', data: { key: 'w/A1', text: 'Use red' }, reply: null };
  const next = wait('reply', { items: [card({ lane: 'progress' })], agents: { A1: { main: { kind: 'claude', started: at(1) } } }, events: [said] });
  assert.match(next, /Its builder never sees the owner's words: relay what belongs in the build with builder resume w\/A1 --quote <its event id> --summary "<100 characters or fewer>", or answer it$/);
});

test("the owner's word on a task in Review or Done names the moves that are the orchestrator's", () => {
  const said = { id: 'm5', ts: at(5), kind: 'item-message', data: { key: 'w/A1', text: 'Still cut off' }, reply: null };
  for (const item of [{ lane: 'review', lane_at: at(2), reopened_at: at(2) }, { lane: 'done', lane_at: at(2) }]) {
    assert.match(wait('reply', { items: [card(item)], events: [said] }),
      /^Act on the owner's reply: .*\. Where it asks for more, the move is yours: builder resume, item review or item reopen$/, item.lane);
  }
});

test("a hand-back's calls wait says where a Found call goes, to retry a rebase run once, and to record an owner step", () => {
  const handed = { A1: { main: { kind: 'claude', started: at(1), done: at(5), handed_back: at(5), calls: [{ at: at(3), text: 'x' }] } } };
  const next = wait('calls', { items: [card({ lane: 'progress', next: "Verify the builder's judgment calls" })], agents: handed });
  assert.match(next, /put each "Found:" call into an unstarted task about the same thing \(item notes\), and file it \(item add\), the task it came from closed or not, only when none is; a fix inside this feature that the builder can still make goes back to them;/);
  assert.match(next, /a rebase run that hands back is yours to try once before the owner/);
  assert.match(next, /a step only the owner can do once the code lands goes on the task with item set w\/A1 --owner-step "<the step>" \[--check "<check>"\]; then builder verified/);
});
