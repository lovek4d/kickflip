// docs/adr/2026-11-17-2330-an-idle-orchestrator-restarts-fresh-once-its-prompt-cache-lapses.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { briefLines, memoryFile } from './brief.mjs';
import { buildBoard, orchestratorWaits } from './domain.mjs';

const NOW = new Date('2026-11-17T23:30:00.000Z');
const hoursAgo = (h) => new Date(NOW.getTime() - h * 60 * 60_000).toISOString();
const card = (key, extra) => ({ key, ref: key.split('/')[1], title: `Title of ${key}`, lane: 'todo', phase: 'new', kind: 'work', ...extra });
const HEAD = [
  'Board brief for /hub at 2026-11-17T23:30:00.000Z. The watcher\'s first wake prints the open waits.',
  "The owner's words are in each task's thread: read it before writing there.",
  'A task that owes nobody anything has had no next step since you last wrote there: ask for Start or Done, ask a question or block it, or leave it.',
];
const TAIL = [
  'A written answer for the owner goes in the thread, never a local path; a visual is an HTML page that draws one (visual add <key> --file <page.html> --title <t>).',
  'Anything you needed and could not find here or on the board is a board gap: file it.',
];

test('the brief lists every open task lane by lane in the board\'s order, then the last day of Done, newest first, then memory', () => {
  const cards = [
    card('hub/T-5', { phase: 'discussing', action: { kind: 'questions', label: 'Answer 2 questions' }, next: 'Answer 2 questions' }),
    card('hub/T-7', { phase: 'discussing', leftIdle: '2026-11-17T19:00:00.000Z' }),
    card('hub/T-8', { phase: 'ready', blocked: true, blockedBy: [{ ref: '#11' }, { ref: 'T-5' }] }),
    card('hub/T-9', { phase: 'staging', blocked: true, blockedBy: [], blockedUntil: 'Fri 9:00' }),
    card('hub/T-1', { ref: '#11', lane: 'progress', waitsOn: 'builder', builder: { words: 'Building · the tests', alive: true } }),
    card('hub/T-2', { ref: '#12', lane: 'progress', waitsOn: 'checking', waits: [{ kind: 'calls' }] }),
    card('hub/T-3', { ref: '#13', lane: 'progress', waitsOn: 'builder', builder: { words: 'Reading · notes', stale: true } }),
    card('hub/T-6', { ref: '#14', lane: 'progress', waitsOn: 'checking', landLine: { words: 'Land failed: tests failed in a.test.mjs', tone: 'danger' }, waits: [{ kind: 'stale' }] }),
    card('hub/T-4', { ref: '#15', lane: 'review', phase: 'merge', waitsOn: 'owner', action: { kind: 'merge', label: 'Merge' }, next: 'Merge' }),
    card('hub/T-10', { ref: '#16', lane: 'review', phase: 'reviewers', waitsOn: 'reviewers', next: 'waits on reviewers' }),
    card('hub/T-11', { lane: 'done', phase: 'closed', closedAt: hoursAgo(23) }),
    card('hub/T-12', { lane: 'done', phase: 'merged', closedAt: hoursAgo(1) }),
    card('hub/T-13', { lane: 'done', phase: 'merged', closedAt: hoursAgo(25) }),
    card('hub/T-14', { lane: 'done', phase: 'closed', closedAt: null }),
  ];
  assert.deepEqual(briefLines({ route: 'hub', cards, memory: { file: '/m/MEMORY.md', exists: true }, now: NOW }), [
    ...HEAD,
    'Todo:',
    '  T-5 hub/T-5 Title of hub/T-5: discussing; waits on the owner: Answer 2 questions',
    '  T-7 hub/T-7 Title of hub/T-7: discussing; owes nobody anything',
    '  T-8 hub/T-8 Title of hub/T-8: ready; blocked by #11, T-5',
    '  T-9 hub/T-9 Title of hub/T-9: staging; blocked until Fri 9:00',
    'In Progress:',
    '  #11 hub/T-1 Title of hub/T-1: Building · the tests',
    '  #12 hub/T-2 Title of hub/T-2: handed back with judgment calls to verify',
    '  #13 hub/T-3 Title of hub/T-3: Reading · notes (stale)',
    '  #14 hub/T-6 Title of hub/T-6: Land failed: tests failed in a.test.mjs',
    'In Review:',
    '  #15 hub/T-4 Title of hub/T-4: waits on the owner: Merge',
    '  #16 hub/T-10 Title of hub/T-10: waits on reviewers',
    'Done in the last 24 h, newest first:',
    '  T-12 hub/T-12 Title of hub/T-12: merged',
    '  T-11 hub/T-11 Title of hub/T-11: closed',
    'Memory: /m/MEMORY.md',
    ...TAIL,
  ]);
});

test('an empty board says none under each heading, and a missing memory file says so', () => {
  assert.deepEqual(briefLines({ route: 'hub', cards: [], memory: { file: '/m/MEMORY.md', exists: false }, now: NOW }), [
    ...HEAD,
    'Todo:', '  none', 'In Progress:', '  none', 'In Review:', '  none', 'Done in the last 24 h, newest first:', '  none',
    'Memory: /m/MEMORY.md (none yet)',
    ...TAIL,
  ]);
});

test("the brief holds none of the owner's words, and an unanswered message or ask is still among the waits", () => {
  // Past CLOSE_KEEPS_WAITS_FROM (thread.mjs), so a close leaves a message since the card's reopen waiting.
  const now = new Date('2026-12-20T12:00:00.000Z');
  const hoursAgo = (h) => new Date(now.getTime() - h * 60 * 60_000).toISOString();
  const item = (id, lane) => ({ id, title: `Task ${id}`, created: hoursAgo(30), lane, phase: lane === 'todo' ? 'discussing' : 'ready', ...(lane === 'done' && { closed_at: hoursAgo(2), last_reopened_at: hoursAgo(20) }) });
  const message = (id) => ({ id: `m-${id}`, ts: hoursAgo(3), kind: 'item-message', data: { key: `w/${id}`, text: 'make it blue' }, reply: null });
  const ask = { id: 'e1', ts: hoursAgo(3), kind: 'ask', data: { text: 'a new idea' } };
  const items = [item('A1', 'todo'), item('A2', 'progress'), item('A3', 'review'), item('A4', 'done'), { id: 'A5', title: 'Task A5', created: hoursAgo(3), from_ask: 'e1' }];
  const built = buildBoard({ now: now.getTime(),owner: {}, events: [message('A1'), message('A2'), message('A3'), message('A4'), ask], threads: {}, working: {}, delivered: {},
    files: [{ slug: 'w', agents: {}, itemFile: { internal: true, items } }] });
  const waits = orchestratorWaits(built);
  for (const id of ['A1', 'A2', 'A3', 'A4']) assert.ok(waits.some((w) => w.key === `w/${id}` && w.kind === 'reply'), `${id}'s message`);
  assert.ok(waits.some((w) => w.key === 'w/A5' && w.kind === 'intake'), 'the ask');
  const text = briefLines({ route: 'hub', cards: built.items.filter((i) => i.kind === 'work'), memory: { file: '/m/MEMORY.md', exists: true }, now }).join('\n');
  assert.doesNotMatch(text, /make it blue|a new idea/);
});

test("memory sits under Claude Code's project folder for the session's repo, each character but a letter or digit a dash", () => {
  assert.equal(memoryFile('/Users/me/dev/kick.flip', { home: '/h', real: (p) => p }), '/h/.claude/projects/-Users-me-dev-kick-flip/memory/MEMORY.md');
});
