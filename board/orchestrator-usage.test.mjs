// [Every agent run keeps its figures for good](../docs/adr/2026-12-18-2030-every-agent-run-keeps-its-figures-for-good.md):
// what a board's orchestrator used by day, read on from its transcript.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { at, home, onHome, site, write } from './board-fixture.mjs';
import { readUsage, storedUsage } from './orchestrator-usage.mjs';

const transcript = () => at('projects', '-repo', 's-orch.jsonl');
const MONDAY = '2026-12-14T12:00:00';
const TUESDAY = '2026-12-15T12:00:00';
// One line of a call: 1M input, 1M output, 1M read from the cache and 1M written to it, half of that for an hour.
/** @param {string} id @param {string} time @param {{model?: string, isSidechain?: boolean}} [options] */
const call = (id, time, { model = 'claude-opus-5-5', ...extra } = {}) => JSON.stringify({ type: 'assistant', timestamp: new Date(time).toISOString(), ...extra,
  message: { id, model, usage: { input_tokens: 1e6, output_tokens: 1e6, cache_read_input_tokens: 1e6, cache_creation_input_tokens: 1e6, cache_creation: { ephemeral_5m_input_tokens: 5e5, ephemeral_1h_input_tokens: 5e5 } } } }) + '\n';
const COST = 4 + 20 + 0.2 + 2.5 + 4;
const usage = async () => { await readUsage(site('orch'), { home }); return storedUsage(site('orch')); };
const days = async () => Object.fromEntries(Object.entries((await usage()).days).map(([day, d]) => [day, [d.calls, Number(d.cost.toFixed(6)), d.unpriced]]));

function ownedBoard(t) {
  onHome(t);
  write(at('kickflip', 'manifest.json'), { sites: { orch: { dir: site('orch'), port: 1, cmd: ['node', '/x/board/server.mjs'], owner: { session: 's-orch', repo: '/repo' } } } });
}

test("each call counts once, on its day, at its model's price", async (t) => {
  ownedBoard(t);
  // One call's lines, a user's, a helper's call, an entry with no call, and a model with no price.
  write(transcript(), call('m1', MONDAY) + call('m1', MONDAY) + JSON.stringify({ type: 'user', message: { content: '"type":"assistant"' } }) + '\n'
    + call('m2', TUESDAY) + call('m3', TUESDAY, { isSidechain: true }) + call('m4', TUESDAY, { model: '<synthetic>' }) + call('m5', TUESDAY, { model: 'claude-new-9' }));
  assert.deepEqual(await days(), { '2026-12-14': [1, COST, 0], '2026-12-15': [2, COST, 1] });
  assert.deepEqual((await usage()).days['2026-12-14'].tokens, { input: 1e6, output: 1e6, cache_read: 1e6, cache_write: 1e6 });
});

test('a later read goes on from where the last one stopped, through a half-written line and a call cut in two', async (t) => {
  ownedBoard(t);
  const second = call('m2', TUESDAY);
  write(transcript(), call('m1', MONDAY) + second.slice(0, 50));
  assert.deepEqual(await days(), { '2026-12-14': [1, COST, 0] });
  fs.appendFileSync(transcript(), second.slice(50));
  assert.deepEqual(await days(), { '2026-12-14': [1, COST, 0], '2026-12-15': [1, COST, 0] });
  // The same call's next line, and nothing new.
  fs.appendFileSync(transcript(), second);
  assert.deepEqual(await days(), { '2026-12-14': [1, COST, 0], '2026-12-15': [1, COST, 0] });
  assert.equal((await usage()).sessions['s-orch'].offset, fs.statSync(transcript()).size);
});

test('a transcript written anew counts only the calls after the last one counted', async (t) => {
  ownedBoard(t);
  write(transcript(), call('m1', MONDAY) + call('m2', '2026-12-14T13:00:00') + call('m3', '2026-12-14T14:00:00'));
  await usage();
  write(transcript(), call('m3', '2026-12-14T14:00:00') + call('m4', TUESDAY));
  assert.deepEqual(await days(), { '2026-12-14': [3, 3 * COST, 0], '2026-12-15': [1, COST, 0] });
});

test('a call of each model an orchestrator can run on has a price', async (t) => {
  ownedBoard(t);
  // 1M of each, so Haiku's prompt is past 100k tokens and takes its higher rates.
  const costs = { 'claude-opus-5-6': COST, 'claude-sonnet-5-6': 2 + 10 + 0.1 + 1.25 + 2, 'claude-fable-5-2': 8 + 40 + 0.2 + 5 + 8,
    'claude-haiku-5-5': 0.5 + 2.5 + 0.05 + 0.3125 + 0.5, 'claude-opus-5-5': COST, 'claude-sonnet-5-5': 2 + 10 + 0.1 + 1.25 + 2 };
  write(transcript(), Object.keys(costs).map((model, i) => call(model, `2026-12-0${i + 1}T12:00:00`, { model })).join(''));
  assert.deepEqual(await days(), Object.fromEntries(Object.values(costs).map((cost, i) => [`2026-12-0${i + 1}`, [1, Number(cost.toFixed(6)), 0]])));
});

test('a Haiku call is priced by how long its prompt is', async (t) => {
  ownedBoard(t);
  const short = JSON.stringify({ type: 'assistant', timestamp: new Date(MONDAY).toISOString(),
    message: { id: 'm1', model: 'claude-haiku-5-5', usage: { input_tokens: 4e4, output_tokens: 1e6, cache_read_input_tokens: 6e4 } } }) + '\n';
  write(transcript(), short);
  assert.deepEqual(await days(), { '2026-12-14': [1, Number((0.004 + 0.5 + 0.0006).toFixed(6)), 0] });
});

// What a board kept while the calls of its transcripts had no price: each day's calls and tokens, no cost, and how far
// each session's transcript was read.
function keptUnpriced(sessions, dayCalls) {
  const day = (calls) => ({ calls, cost: 0, unpriced: calls, tokens: { input: calls * 1e6, output: calls * 1e6, cache_read: calls * 1e6, cache_write: calls * 1e6 } });
  write(site('orch', 'data', 'orchestrator-usage.json'), {
    days: Object.fromEntries(Object.entries(dayCalls).map(([name, calls]) => [name, day(calls)])),
    sessions: Object.fromEntries(sessions.map(([session, text]) => [session, { offset: Buffer.byteLength(text), last: null, at: new Date(TUESDAY).toISOString() }])),
  });
}
const opus = { model: 'claude-opus-5-6' };

test('a day with unpriced calls is counted again from every session that had them, once', async (t) => {
  ownedBoard(t);
  const old = call('m1', MONDAY, opus);
  const current = call('m2', MONDAY, opus) + call('m3', TUESDAY, opus);
  write(at('projects', '-repo', 's-old.jsonl'), old);
  write(transcript(), current);
  keptUnpriced([['s-old', old], ['s-orch', current]], { '2026-12-14': 2, '2026-12-15': 1 });
  const priced = { '2026-12-14': [2, 2 * COST, 0], '2026-12-15': [1, COST, 0] };
  assert.deepEqual(await days(), priced);
  assert.deepEqual(await days(), priced);
  // And the calls after it are counted on top.
  fs.appendFileSync(transcript(), call('m4', TUESDAY, opus));
  assert.deepEqual(await days(), { '2026-12-14': [2, 2 * COST, 0], '2026-12-15': [2, 2 * COST, 0] });
});

test('a day whose transcript is gone stays as it is', async (t) => {
  ownedBoard(t);
  const gone = call('m1', MONDAY, opus);
  const current = call('m2', MONDAY, opus) + call('m3', TUESDAY, opus);
  write(transcript(), current);
  keptUnpriced([['s-gone', gone], ['s-orch', current]], { '2026-12-14': 2, '2026-12-15': 1 });
  assert.deepEqual(await days(), { '2026-12-14': [2, 0, 2], '2026-12-15': [1, COST, 0] });
});

test('a day with a call of a model still unpriced says how many', async (t) => {
  ownedBoard(t);
  const current = call('m1', MONDAY, opus) + call('m2', MONDAY, { model: 'claude-new-9' });
  write(transcript(), current);
  keptUnpriced([['s-orch', current]], { '2026-12-14': 2 });
  assert.deepEqual(await days(), { '2026-12-14': [2, COST, 1] });
});

test('a board with no orchestrator, or no transcript of its session, keeps nothing', async (t) => {
  onHome(t);
  write(at('kickflip', 'manifest.json'), { sites: { orch: { dir: site('orch'), port: 1, cmd: ['node', '/x/board/server.mjs'] } } });
  // As JSON: a fallback readJSON answers carries its read mark, a symbol.
  assert.equal(JSON.stringify(await usage()), '{}');
  ownedBoard(t);
  assert.equal(JSON.stringify(await usage()), '{}');
});
