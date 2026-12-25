// [Every agent is a row in one table, and one command stops any of them](../docs/adr/2026-12-25-0045-every-agent-is-a-row-in-one-table-and-one-command-stops-any-of-them.md)
// What each kind of agent is launched with: its own brief, its folder, its tools, its name and its log.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { AGENT_KINDS, plans } from './agent-kinds.mjs';
import { home, scratchRepo } from './board-fixture.mjs';
import { launchRun, LAUNCHES } from './headless.mjs';
import { builderRepo } from './worktree.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { listBoard } from '../shared/test-helpers.mjs';

const AT = '2026-12-24T10:00:00.000Z';
const brief = { heading: 'Brief for round 1', text: 'Settled: the footer folds.', at: AT };

// A board of one task whose build has a worktree, and the launch of a run of it. → the adapter's arguments
async function launchOf(t, card, { item = {}, record = {}, ...options } = {}) {
  const { HOME } = process.env;
  process.env.HOME = home;
  t.after(() => { process.env.HOME = HOME; });
  const site = tempDir('kinds-');
  const data = path.join(site, 'data');
  const repo = scratchRepo();
  listBoard(site, repo);
  const tree = tempDir('tree-');
  fs.mkdirSync(path.join(data, 'agents'), { recursive: true });
  const write = (name, value) => fs.writeFileSync(path.join(data, name), typeof value === 'string' ? value : JSON.stringify(value));
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ items: 'data/items.json', slug: 't', repo }));
  write('events.jsonl', '');
  write('owner.json', { topics: [], items: [] });
  write('items.json', { items: [{ id: 'A1', title: 'feat(board): one', lane: 'progress', ...item }] });
  write('agents/A1.json', { label: 'Builder', kind: 'claude', started: AT, worktree: { path: tree, branch: 'main', repo }, ...record });
  const { agent } = card;
  if (agent) write(`agents/A1@${agent}.json`, { label: 'Builder', kind: card.kind, started: AT, brief: { kind: card.kind, at: AT, brief } });
  let sent;
  await launchRun(site, { key: 't/A1', model: 'opus', ...card }, { ...options, launch: async (args) => { sent = args; return { pid: process.pid, sessionId: 's1', log: args.log }; } });
  const place = (text) => [[tree, '<tree>'], [builderRepo(site, { id: 'A1' }).lands.dir, '<repo>'], [site, '<site>'], [path.basename(site), '<route>'], [home, '<home>']].reduce((said, [dir, name]) => said.replaceAll(dir, name), text);
  return { ...sent, prompt: place(sent.prompt), cwd: place(sent.cwd), system: sent.system && place(sent.system), log: path.basename(sent.log).replace(/-A1-.*/, '') };
}

/** @type {Record<string, any[]>} */
const KINDS = {
  builder: [{}, {}, { cwd: '<tree>', role: 'builder', label: 'Builder', log: 'builder', opens: /You are the headless builder/ }],
  helper: [{ kind: 'helper', agent: 'tests', task: 'Write tests' }, {}, { cwd: '<tree>', role: 'builder', label: 'Helper tests', log: 'helper', opens: /helper/ }],
  lander: [{}, { lander: true }, { cwd: '<tree>', role: 'builder', label: 'Lander', log: 'lander', opens: /land/ }],
  rebase: [{}, { item: { rebase_run: { pr: 9, base: 'main', conflict: 'a@b', at: AT } }, record: { label: 'Rebase' } }, { cwd: '<tree>', role: 'builder', label: 'Rebase run', log: 'rebase', opens: /rebase/ }],
  grill: [{ kind: 'grill', agent: 'grill-1', brief }, {}, { cwd: '<repo>', role: 'planner', label: 'Grill planner', log: 'planner', opens: /grill/ }],
  prototype: [{ kind: 'prototype', agent: 'prototype-1', brief, asks: [{ note: 'Bigger' }] }, {}, { cwd: '<repo>', role: 'planner', label: 'Prototype planner', log: 'planner', opens: /prototype/ }],
  visual: [{ kind: 'visual', agent: 'visual-1', brief }, {}, { cwd: '<repo>', role: 'visual', label: 'Visual planner', log: 'visual', opens: /visual/ }],
  reader: [{ kind: 'reader', agent: 'reader-1', brief }, {}, { cwd: '<repo>', role: 'reading', label: 'Reader', log: 'reader', opens: /reader/ }],
};
/** A reader the owner's /name started, which names the skill. @type {any[]} */
const SKILL_RUN = [{ kind: 'reader', agent: 'reader-1', brief, skill: 'tdd', text: 'the flow' }, {}, { cwd: '<tree>', role: 'skill', label: '/tdd', log: 'reader', opens: /^\/tdd the flow$/ }];

for (const [kind, [card, options, wants]] of Object.entries({ ...KINDS, skill: SKILL_RUN })) {
  test(`a ${kind} launches with its own brief, folder, tools, name and log`, async (t) => {
    const sent = await launchOf(t, card, options);
    const planner = plans({ kind: card.kind });
    assert.deepEqual([sent.cwd, sent.role, sent.run.label, sent.log], [wants.cwd, wants.role, wants.label, wants.log]);
    assert.match(sent.prompt, wants.opens);
    assert.deepEqual([sent.kind, sent.builder], ['claude', planner ? false : undefined]);
    assert.equal(Boolean(sent.system && sent.deny), kind === 'skill', 'only a skill gets the board its words apart from its prompt');
  });
}

test('every kind of agent has a row for its launch, and is launched here', () => {
  const kinds = Object.keys(AGENT_KINDS).sort();
  assert.deepEqual(Object.keys(LAUNCHES).sort(), kinds);
  assert.deepEqual(Object.keys(KINDS).sort(), kinds);
});
