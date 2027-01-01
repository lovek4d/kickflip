import { test } from 'node:test';
import assert from 'node:assert/strict';
import { builderBrief, landerBrief, plannerBrief, readerBrief, rebaseBrief } from './agent-briefs.mjs';
import { helperBrief } from './helper-brief.mjs';
import { commandsFor } from './brief-commands.mjs';
import { newsLines } from './builder-news.mjs';
import { COMMANDS } from './commands.mjs';
import { rerunBrief, resumeBrief } from './headless.mjs';
import { ROLES, TOOLS, callOf } from './mcp-tools.mjs';
import { skillBrief } from './skill-brief.mjs';
import { fallbackLine, mcpArgs } from '../shared/board-cli.mjs';

// [Agents call the board through its server's MCP endpoint](../docs/adr/2026-12-05-1030-agents-call-the-board-through-its-servers-mcp-endpoint.md)
const card = { route: 'shop', key: 'w/A1', ref: 'ENG-1', title: 'Make it go', notes: '/n/a1.md', thread: '/t.jsonl', worktree: '/wt/A1', repo: '/r/shop', base: 'main', text: 'Look here',
  brief: { heading: 'Brief for round 1', text: 'Settled: the footer folds.', skills: ['code-review'] } };
const takeover = { pr: 9, news: ['Rename it'], lines: ['love: go'] };
// Every kind of brief with the parts each may hold, by the role whose tools its agent gets (headless.mjs launchRun).
const briefsOf = (tools) => {
  const c = { ...card, tools };
  return [
    ['builder', 'builder', builderBrief({ ...c, takeover, rework: { text: 'Make it blue', after: 'landed', work: 'carried' } })],
    ['fix run', 'builder', builderBrief({ ...c, fix: { pr: 9, failing: ['lint'] } })],
    ['lander', 'builder', landerBrief({ ...c, why: 'a conflict', resumed: true, answers: [{ ask: 'ask1', question: 'Keep it?', answer: 'Yes' }] })],
    ['rebase run', 'builder', rebaseBrief({ ...c, pr: 9 })],
    ['helper', 'builder', helperBrief({ ...c, agent: 'tests', task: 'Write tests', writes: true, cwd: '/wt/A1-tests' })],
    ['grill', 'planner', plannerBrief({ ...c, kind: 'grill' })],
    ['grill beside', 'planner', plannerBrief({ ...c, kind: 'grill', agent: 'grill-1' })],
    ['prototype', 'planner', plannerBrief({ ...c, kind: 'prototype', asks: [{ question: 'q1', note: 'Bigger' }] })],
    ['reader', 'reading', readerBrief({ ...c, agent: 'reader-1' })],
    ['page reader', 'reading', readerBrief({ ...c, agent: 'reader-1', brief: { ...c.brief, report: 'page' }, visuals: ['visuals/A1/a.html'] })],
    ['skill', 'skill', skillBrief({ ...c, agent: 'reader-1', skill: 'tdd', cwd: '/r/shop' })],
  ];
};
const TOOL_CALL = /`mcp__kickflip__(\w+)(?: (\{.*?\}))?`/g;
const SPACED = Object.keys(COMMANDS).filter((name) => name.includes(' '));

test("a Claude agent's brief of each kind names only its role's tools, each call with fields the tool has and all it needs, and no shell command", () => {
  for (const [kind, role, brief] of briefsOf(true)) {
    const calls = [...brief.matchAll(TOOL_CALL)];
    assert.ok(calls.some(([, name]) => name === 'builder_done'), `${kind}: it finishes with its tool`);
    assert.equal(calls.length, brief.split('mcp__kickflip__').length - 1, `${kind}: every full tool name is a call`);
    for (const [said, name, input = '{}'] of calls) {
      assert.ok(ROLES[role].includes(name), `${kind}: ${role} has ${name}`);
      const given = JSON.parse(input);
      callOf(name, Object.fromEntries(Object.entries(given).filter(([field]) => !TOOLS[name].paths.includes(field))));
      for (const field of TOOLS[name].input.required) assert.ok(field in given, `${kind}: ${said} gives ${field}`);
      for (const [field, value] of Object.entries(given)) assert.equal(Array.isArray(value), TOOLS[name].input.properties[field].type === 'array', `${kind}: ${said}, ${field}`);
    }
    assert.ok(!brief.includes('kickflip board --site'), `${kind}: no shell command`);
    for (const command of SPACED) assert.ok(!new RegExp(`\\b${command}\\b`).test(brief), `${kind}: "${command}" is named as its tool`);
    const flags = brief.replace(/`(?:git|gh) [^`]*`/g, '').match(/(?<![\w-])--[a-z][\w-]*/g) ?? [];
    assert.deepEqual(flags.filter((flag) => flag !== '--force-with-lease'), [], `${kind}: no shell flag`);
  }
});

// [An instruction is said once, when it matters](../docs/adr/2026-12-31-2210-an-instruction-is-said-once-when-it-matters.md)
test("a builder with the board's tools is told when to use each, and the tool or its answer says how; every rule on stopping, edits and the owner stays", () => {
  const brief = builderBrief({ ...card, tools: true });
  for (const tool of ['builder_ask', 'builder_asks', 'builder_call', 'agent_launch', 'turn', 'ask', 'visual_add']) assert.ok(brief.includes(`\`${tool}\``), `it names ${tool}`);
  for (const rule of ['Never restart the hub', 'never wait on a person', "the owner's message wins", '"New on w/A1 while you build: …"', 'never leave one running detached', "don't make it another way: ask", '`owner-step`', "don't rebase before you finish", 'Stop once done returns']) assert.ok(brief.includes(rule), rule);
  const says = (tool, field) => (field ? TOOLS[tool].input.properties[field] : TOOLS[tool]).description;
  assert.match(says('turn'), /one test file and a type check aren't heavy/);
  assert.match(says('visual_add', 'file'), /copy \S*visual-shell\.html and fill it/);
  // Claude Code cuts a longer description off.
  for (const [name, { description }] of Object.entries(TOOLS)) assert.ok(description.length <= 2048, name);
});

test("a prototype's brief keeps its calls whole, and a resumed builder's land brief leaves out what its own brief said", () => {
  const prototype = plannerBrief({ ...card, tools: true, kind: 'prototype' });
  for (const call of ['ask', 'turn', 'visual_add']) assert.ok(prototype.includes(`\`mcp__kickflip__${call} {`), call);
  const land = (resumed) => landerBrief({ ...card, tools: true, resumed, why: 'a conflict' });
  assert.ok(!land(true).includes('item_thread') && !land(true).includes('a Conventional subject'));
  assert.ok(land(false).includes('item_thread') && land(false).includes('a Conventional subject'), 'a fresh lander has no brief but this');
});

test("a brief for an agent with no tools names the same commands as the shell runs them, and those its tools' descriptions stand for, and no tool", () => {
  const withTools = briefsOf(true);
  for (const [i, [kind, , brief]] of briefsOf(false).entries()) {
    assert.ok(!brief.includes('mcp__'), kind);
    assert.ok(!Object.keys(TOOLS).some((name) => name.includes('_') && new RegExp(`\\b${name}\\b`).test(brief)), `${kind}: no tool by its short name`);
    const shell = [...brief.matchAll(/`kickflip board --site shop ([a-z]+(?: [a-z]+)?)/g)].map(([, words]) => (Object.hasOwn(COMMANDS, words) ? words : words.split(' ')[0]));
    let at = 0;
    for (const [, name] of withTools[i][2].matchAll(TOOL_CALL)) {
      at = shell.indexOf(TOOLS[name].command, at) + 1;
      assert.ok(at, `${kind}: ${name} in the same place`);
    }
  }
});

test('one input makes both forms: quoted text, a list, a switch and an undefined field left out', () => {
  const claude = commandsFor({ route: 'shop', role: 'builder' });
  const codex = commandsFor({ route: 'shop', role: 'builder', tools: false });
  const input = { key: 'w/A1', text: '<why>', kind: 'not-caused', check: 'lint', agent: undefined };
  assert.equal(claude.call('builder call', input), '`mcp__kickflip__builder_call {"key":"w/A1","text":"<why>","kind":"not-caused","check":["lint"]}`');
  assert.equal(codex.call('builder call', input), '`kickflip board --site shop builder call w/A1 "<why>" --kind not-caused --check lint`');
  assert.equal(codex.call('builder asks', { key: 'w/A1', wait: true }), '`kickflip board --site shop builder asks w/A1 --wait`');
  assert.deepEqual([claude, codex].map((c) => c.named('builder done')), ['builder_done', 'builder done']);
  assert.deepEqual([claude, codex].map((c) => c.flag('builder done', 'body-file', '<path>')), ['`"body-file":"<path>"`', '--body-file <path>']);
  assert.deepEqual([claude, codex].map((c) => c.flag('agent launch', 'writes', true)), ['`"writes":true`', '--writes']);
  const heavy = { command: '<command>', quiet: true };
  assert.deepEqual([claude, codex].map((c) => c.call('turn', heavy)), ['`mcp__kickflip__turn {"command":["<command>"],"quiet":true}`', '`kickflip board --site shop turn --quiet -- <command>`']);
  const answering = { role: 'skill', route: 'shop' };
  assert.deepEqual([true, false].map((tools) => commandsFor({ ...answering, tools }).flag('answer post', 'ref', '{"id":12}')), ['`"ref":["{\\"id\\":12}"]`', '--ref \'{"id":12}\'']);
});

test('a command the role has no tool for, a field the command does not take and a call short of a field throw, in either form', () => {
  for (const tools of [true, false]) {
    const c = commandsFor({ route: 'shop', role: 'visual', tools });
    assert.throws(() => c.call('builder ask', { key: 'w/A1', text: 'x' }), /the visual role has no tool for "builder ask"/);
    assert.throws(() => c.named('item set'), /no tool for "item set"/);
    assert.throws(() => c.call('visual add', { key: 'w/A1', file: 'x', title: 'y', colour: 'z' }), /visual add takes no colour/);
    assert.throws(() => c.flag('builder done', 'colour'), /builder done takes no colour/);
    assert.throws(() => c.call('visual add', { key: 'w/A1', file: 'x' }), /visual add needs title/);
  }
});

test("a launched agent's system prompt names the shell command only as its fallback, and the orchestrator's says its commands are tools", () => {
  const lineOf = (role) => mcpArgs('shop', role, 1).at(-1);
  for (const role of ['builder', 'planner', 'visual', 'reading', 'skill']) assert.equal(lineOf(role), fallbackLine('shop'), role);
  assert.match(fallbackLine('shop'), /Only if they are missing or can't connect, run the same command in the shell: `kickflip board --site shop /);
  assert.match(lineOf('orchestrator'), /Call the tool wherever your instructions name a `kickflip board/);
});

test("the words a resumed build is given name its tools, and news names them as its record's kind runs them", () => {
  for (const said of [rerunBrief({ ref: 'A1', worktree: '/wt', news: [], from: 'land', pr: null }), resumeBrief({ ref: 'A1', worktree: '/wt', cleared: 'unblocked' })]) {
    assert.match(said, /builder_start/);
    assert.match(said, /builder_notes/);
    assert.doesNotMatch(said, /builder (start|notes|done)\b/);
  }
  const news = [{ from: 'land', text: 'a test failed' }];
  assert.match(newsLines('w/A1', news, 'claude').join('\n'), /"file":\["<test file>"\][^]*ask with builder_ask\./);
  assert.match(newsLines('w/A1', news, 'codex').join('\n'), /a --file "<test file>" for each[^]*ask with builder ask\./);
});
