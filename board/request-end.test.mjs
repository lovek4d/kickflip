// A card's Grill or Prototype request stays ended once something ended it: the planner that drew it, whose record a
// later build moves to a past run, or the orchestrator's reply. An ended request opens no wait and is never overdue.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { at, site, write, wave } from './board-fixture.mjs';
import { buildBoard } from './domain.mjs';
import { overduePrototypes, PROTOTYPE_WAIT } from './prototype-waits.mjs';
import { outsideData, readSnapshot } from './snapshot.mjs';

const ASKED = '2026-10-23T10:00:00.000Z';
const REQUEST = { grill: 'grill-more', prototype: 'prototype-request' };
const WAIT = { grill: 'grill', prototype: 'prototype' };
const UNDER_WAY = { grill: 'grilling', prototype: 'prototyping' };
const agentFile = (name) => at('waves', 'w', 'agents', `${name}.json`);
const build = { kind: 'claude', started: '2026-10-23T10:20:00.000Z' };

const HOUR = 60 * 60000;

// The board's view of A1 after the owner's request of kind, with what write() adds to it, and what is overdue after ms.
const requested = (t, kind, ...writes) => requestedFor(t, kind, PROTOTYPE_WAIT, ...writes);
async function requestedFor(t, kind, after, ...writes) {
  const was = process.env.HOME;
  process.env.HOME = at('..');
  t.after(() => { process.env.HOME = was; });
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'feat: one', phase: 'ready', created: '2026-10-21' }] });
  const events = [{ id: 'r1', ts: ASKED, kind: REQUEST[kind], data: { key: 'w/A1' } }];
  write(site('orch', 'data', 'events.jsonl'), `${JSON.stringify(events[0])}\n`);
  for (const [file, value] of writes) write(file, value);
  const built = buildBoard(await readSnapshot(site('orch'), await outsideData(site('orch'))));
  const card = built.items.find((i) => i.key === 'w/A1');
  return {
    underWay: card[UNDER_WAY[kind]],
    waits: card.waits.map((w) => w.kind).filter((k) => k === WAIT[kind]),
    overdue: overduePrototypes(built, events, Date.parse(ASKED) + after).map((w) => w.request),
  };
}

// A1 with briefs, its prototype asked for.
const briefed = (...briefs) => [at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'feat: one', phase: 'prototyping', created: '2026-10-21', briefs }] }];
const BRIEF = { kind: 'prototype', at: ASKED, brief: { text: 'Draw it.', at: '2026-10-23T10:01:00.000Z' } };

// [A due launch is the board's until it fails, and the failure is stored](../docs/adr/2026-12-24-2345-a-due-launch-is-the-boards-until-it-fails.md)
test("a prototype whose brief is written is the board's to start, so a pause of an hour makes it no reminder", async (t) => {
  assert.deepEqual((await requestedFor(t, 'prototype', HOUR, briefed(BRIEF))).overdue, []);
});

test('a prototype a hold queued is reminded of by nobody', async (t) => {
  const queued = [site('orch', 'data', 'queued-planners.json'), { 'w/A1#prototype': { kind: 'prototype' } }];
  assert.deepEqual((await requestedFor(t, 'prototype', HOUR, briefed(), queued)).overdue, []);
});

test('a prototype whose brief is still owed is reminded of, whatever other brief is written', async (t) => {
  const { brief, ...owed } = BRIEF;
  assert.deepEqual((await requestedFor(t, 'prototype', HOUR, briefed(owed, { ...BRIEF, kind: 'visual' }))).overdue, ['r1']);
});

for (const kind of ['prototype', 'grill']) {
  test(`a ${kind} round that ended with no question stays ended once a build starts`, async (t) => {
    const drawn = { kind, started: '2026-10-23T10:00:00.000Z', done: '2026-10-23T10:05:00.000Z' };
    const seen = await requested(t, kind, [agentFile(`A1@past-${Date.parse(drawn.started)}`), drawn], [agentFile('A1'), build]);
    assert.deepEqual(seen, { underWay: false, waits: [], overdue: [] });
  });

  test(`a ${kind} request nobody took up is still waited on`, async (t) => {
    const seen = await requested(t, kind);
    assert.deepEqual(seen, { underWay: true, waits: [WAIT[kind]], overdue: kind === 'prototype' ? ['r1'] : [] });
  });

  test(`a reply to a ${kind} request ends it`, async (t) => {
    const seen = await requested(t, kind, [site('orch', 'data', 'replies', 'r1.md'), 'Drawn.']);
    assert.deepEqual(seen, { underWay: false, waits: [], overdue: [] });
  });
}
