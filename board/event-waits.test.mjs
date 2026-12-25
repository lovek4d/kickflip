// docs/adr/2026-11-15-1200-an-event-with-no-task-waits-on-the-orchestrator-until-acted-on.md: a slack-question is an
// orchestrator wait, as an overnight triage is, until the command that acts on it runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventWaits } from './domain.mjs';

const AT = '2026-11-15T10:00:00.000Z';
const LATER = '2026-11-15T10:20:00.000Z';
const brief = (waits) => waits.map(({ key, ref, kind, since, picked, link }) => ({ key, ref, kind, since, picked, link }));

test('a slack-question waits until a slack command records it handled: slack-handled names its event', () => {
  const asked = { id: 'e4', ts: AT, kind: 'slack-question', data: { reviewer: 'Ann', from: 'reviewer', answer: true } };
  const quiet = { id: 'e5', ts: AT, kind: 'slack-question', data: { reviewer: 'Ann', from: 'owner', answer: false } };
  const waits = eventWaits([asked, quiet]);
  assert.deepEqual(brief(waits), [
    { key: 'e4', ref: 'Slack · Ann', kind: 'slack-question', since: AT, picked: null, link: '' },
    { key: 'e5', ref: 'Slack · Ann', kind: 'slack-question', since: AT, picked: null, link: '' },
  ]);
  assert.match(waits[0].next, /slack answer e4 --text .*slack task e4 <file>.*slack skip e4/);
  assert.match(waits[1].next, /slack thread e5, then act on it .*; it names no kickflip, so nothing posts back to it$/);
  const handled = (id) => ({ id: `h-${id}`, ts: LATER, kind: 'slack-handled', data: { id, by: 'answer' } });
  assert.deepEqual(eventWaits([asked, quiet, handled('e4')]).map((w) => w.key), ['e5']);
  assert.deepEqual(eventWaits([asked, quiet, handled('e4'), handled('e5')]), []);
});

// [Auto Review comes out until it is designed again](../docs/adr/2026-12-25-1400-auto-review-comes-out-until-it-is-designed-again.md)
test('the waits come in event order, and the events a past Auto Review left in the log open none', () => {
  const events = [
    { id: 's1', ts: '2026-11-15T09:00:00.000Z', kind: 'slack-question', data: { reviewer: 'Ann', answer: true } },
    { id: 'p1', ts: AT, kind: 'pr-review', data: { pr: 12, head: 'aaa' } },
    { id: 'r1', ts: AT, kind: 'review-failed', data: { pr: 12, answer: 'post', error: 'gh down' } },
    { id: 's2', ts: LATER, kind: 'slack-question', data: { reviewer: 'Bo', answer: true } },
  ];
  assert.deepEqual(eventWaits(events).map((w) => w.key), ['s1', 's2']);
});
