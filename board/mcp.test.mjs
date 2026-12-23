import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startBoard } from '../shared/start-board.mjs';
import { COMMANDS } from './commands.mjs';
import { ROLES, TOOLS, callOf } from './mcp-tools.mjs';

// docs/adr/2026-12-05-1030-agents-call-the-board-through-its-servers-mcp-endpoint.md
// The board's MCP endpoint: POST /mcp/<role>, JSON-RPC in and out, the role's tools only, each running the command
// commands.mjs runCommand runs for the CLI.
const route = 'mcpshop';
const site = path.join(home, '.claude', 'kickflip', 'sites', route);
process.env.KICKFLIP_HUB_PORT = '1';
process.env.KICKFLIP_RENDER_CHECK = 'off';

async function withBoard(t, run) {
  fs.rmSync(site, { recursive: true, force: true });
  fs.mkdirSync(path.join(site, 'data', 'threads'), { recursive: true });
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'Shop', items: 'data/items.json', slug: 's' }));
  fs.writeFileSync(path.join(site, 'data', 'items.json'), JSON.stringify({ items: [{ id: 'A1', title: 'One', lane: 'todo', phase: 'discussing' }] }));
  fs.writeFileSync(path.join(site, 'data', 'owner.json'), '{"items":[]}');
  fs.writeFileSync(path.join(site, 'data', 'threads', 's__A1.jsonl'), JSON.stringify({ ts: '2026-12-05T10:00:00.000Z', who: 'love', text: 'Make it blue' }) + '\n');
  // The agents the board asked for. None starts: a real one would outlive the test and write in its scratch HOME.
  const asked = [];
  const b = await startBoard(t, { site, launch: async ({ kind, cwd }) => { asked.push({ kind, cwd }); throw new Error('this test launches no agent'); } });
  await b.settled();
  let n = 0;
  const rpc = async (role, method, params) => {
    const r = await fetch(`${b.base}/mcp/${role}`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }) });
    return { status: r.status, body: r.status === 200 ? await r.json() : await r.text() };
  };
  const call = async (role, name, args) => (await rpc(role, 'tools/call', { name, arguments: args })).body;
  await run({ ...b, rpc, call, asked });
}

test('initialize names the server, echoes a version it speaks, and offers tools and resources', (t) => withBoard(t, async ({ rpc }) => {
  const { status, body } = await rpc('builder', 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
  assert.equal(status, 200);
  assert.equal(body.result.protocolVersion, '2025-06-18');
  assert.equal(body.result.serverInfo.name, 'kickflip');
  assert.ok(body.result.capabilities.tools && body.result.capabilities.resources);
  assert.match(body.result.instructions, /\/mcpshop/);
}));

test('a notification is accepted with no body, and a path with no role is not found', (t) => withBoard(t, async ({ base }) => {
  const r = await fetch(`${base}/mcp/builder`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
  assert.equal(r.status, 202);
  assert.equal(await r.text(), '');
  assert.equal((await fetch(`${base}/mcp/janitor`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"ping"}' })).status, 404);
  assert.equal((await fetch(`${base}/mcp/builder`)).status, 405, 'no server-sent stream: a GET is refused');
}));

test("each role lists only its own tools, a builder's about 15, and the orchestrator's every command", (t) => withBoard(t, async ({ rpc }) => {
  for (const [role, names] of Object.entries(ROLES)) {
    const { body } = await rpc(role, 'tools/list', {});
    assert.deepEqual(body.result.tools.map((tool) => tool.name).sort(), [...names].sort(), role);
  }
  assert.ok(ROLES.builder.length <= 15, `the builder has ${ROLES.builder.length} tools`);
  const covered = new Set(ROLES.orchestrator.map((name) => COMMANDS[TOOLS[name].command]));
  const missing = Object.keys(COMMANDS).filter((name) => !covered.has(COMMANDS[name]));
  assert.deepEqual(missing, ['land run'], "every command is a tool of the orchestrator but the land pass's own");
}));

test('every tool runs a command, its positionals and flags are ones the command takes, and its schema is closed', () => {
  for (const [name, tool] of Object.entries(TOOLS)) {
    const command = COMMANDS[tool.command];
    assert.ok(command, `${name} runs ${tool.command}, which is no command`);
    const [params, allowed] = command;
    const flags = new Set(allowed.map((a) => a.replace(/^\.\.\./, '')));
    // An optional positional the command also takes as a flag (builder progress's detail or --text) is the flag alone.
    const needed = params.filter((p) => !p.endsWith('?'));
    assert.ok(tool.args.length >= needed.length && tool.args.length <= params.length, `${name} names each positional of ${tool.command}`);
    for (const prop of Object.keys(tool.input.properties)) {
      assert.ok(tool.args.includes(prop) || flags.has(prop), `${name}.${prop} is no positional or flag of ${tool.command}`);
    }
    assert.equal(tool.input.additionalProperties, false, name);
    assert.ok(tool.description.length > 20, `${name} says what it does`);
  }
});

test('a tool call maps its input onto the command: positionals in order, a string or number a value, true a bare flag, a list repeated', () => {
  assert.deepEqual(callOf('builder_progress', { key: 's/A1', phase: 'building', text: 'the tests' }), { name: 'builder progress', args: ['s/A1'], flags: { phase: ['building'], text: ['the tests'] } });
  assert.deepEqual(callOf('ask', { route: 'other', question: 'Why X?', from: 's/A1' }), { name: 'ask', args: ['other', 'Why X?'], flags: { from: ['s/A1'] } });
  const minutes = 5;
  assert.deepEqual(callOf('asks', { wait: true, timeout: minutes }), { name: 'asks', args: [], flags: { wait: true, timeout: ['5'] } });
  assert.deepEqual(callOf('asks', { wait: false }), { name: 'asks', args: [], flags: {} });
  assert.throws(() => callOf('builder_done', { key: 's/A1', 'body-file': 'body.md' }), /--body-file takes an absolute path/);
});

test('a tool call runs its command in the server and returns what the CLI prints', (t) => withBoard(t, async ({ call, settled }) => {
  const read = await call('builder', 'item_thread', { key: 's/A1' });
  assert.equal(read.result.isError, false);
  assert.match(read.result.content[0].text, /Make it blue/);
  const wrote = await call('orchestrator', 'thread', { key: 's/A1', text: 'Looking at it.' });
  assert.equal(wrote.result.isError, false, wrote.result.content[0].text);
  assert.match(wrote.result.content[0].text, /thread line on/);
  await settled();
  assert.match(fs.readFileSync(path.join(site, 'data', 'threads', 's__A1.jsonl'), 'utf8'), /Looking at it\./);
}));

test("a refusal comes back as the tool's error, and a tool outside the role as the call's", (t) => withBoard(t, async ({ call }) => {
  const refused = await call('builder', 'item_thread', { key: 's/Z9' });
  assert.equal(refused.result.isError, true);
  assert.match(refused.result.content[0].text, /Z9/);
  const outside = await call('builder', 'thread', { key: 's/A1', text: 'x' });
  assert.equal(outside.error.code, -32602);
  assert.match(outside.error.message, /no tool thread for the builder role/);
  const unknown = await call('builder', 'item_thread', { key: 's/A1', colour: 'blue' });
  assert.equal(unknown.result.isError, true);
  assert.match(unknown.result.content[0].text, /item_thread takes no colour/);
}));

test("a task's thread, notes and summary are resources, and waits a tool", (t) => withBoard(t, async ({ rpc, call }) => {
  const { body: templates } = await rpc('builder', 'resources/templates/list', {});
  assert.ok(templates.result.resourceTemplates.some((r) => r.uriTemplate === `kickflip://${route}/{file}/{id}/thread`));
  const { body: thread } = await rpc('builder', 'resources/read', { uri: `kickflip://${route}/s/A1/thread` });
  assert.match(thread.result.contents[0].text, /Make it blue/);
  const { body: summary } = await rpc('builder', 'resources/read', { uri: `kickflip://${route}/s/A1` });
  assert.equal(JSON.parse(summary.result.contents[0].text).title, 'One');
  const { body: missing } = await rpc('builder', 'resources/read', { uri: `kickflip://${route}/s/Z9` });
  assert.match(missing.error.message, /no task s\/Z9/);
  const waits = await call('orchestrator', 'waits', {});
  assert.equal(waits.result.isError, false);
}));

// docs/adr/2026-12-07-2300-each-thread-line-names-who-acted.md
test("each call's thread line names its actor: the URL's run, the orchestrator's tools, and the owner's signed-in tap", (t) => withBoard(t, async ({ call, base, settled }) => {
  const run = { key: 's/A1', agent: 'reader-1', label: 'Reader' };
  const record = (more) => fs.writeFileSync(path.join(site, 'data', 'agents', 'A1@reader-1.json'), JSON.stringify({ kind: 'reader', model: 'opus', beside: true, started: '2026-12-07T10:00:00.000Z', ...more }));
  fs.mkdirSync(path.join(site, 'data', 'agents'), { recursive: true });
  record({});
  const report = path.join(site, 'report.md');
  fs.writeFileSync(report, '# It holds\n');
  const posted = await call(`reading?run=${encodeURIComponent(JSON.stringify(run))}`, 'report_post', { key: 's/A1', file: report });
  assert.equal(posted.result.isError, false, posted.result.content[0].text);
  // Done, so the owner's Block below stops no agent and writes its own line alone.
  record({ done: '2026-12-07T10:05:00.000Z' });
  assert.equal((await call('orchestrator', 'thread', { key: 's/A1', text: 'Read it.' })).result.isError, false);
  const tap = await fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'card-hold', key: 's/A1', hold: true }) });
  assert.equal(tap.status, 200, await tap.text());
  await settled();
  const written = fs.readFileSync(path.join(site, 'data', 'threads', 's__A1.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).slice(1);
  assert.deepEqual(written.map((m) => m.actor), [{ role: 'reading', run }, { role: 'orchestrator' }, { role: 'owner' }]);
  const forged = await fetch(`${base}/mcp/reading?run=%7B`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"ping"}' });
  assert.equal(forged.status, 400);
}));

// docs/adr/2026-12-17-2015-item-brief-is-an-mcp-tool-only.md
test("the orchestrator's item_brief tool writes a brief into the task's notes, the one path to a brief", (t) => withBoard(t, async ({ call, settled, asked }) => {
  const draft = path.join(site, 'draft.md');
  fs.writeFileSync(draft, 'Ask what blue means.');
  const r = await call('orchestrator', 'item_brief', { key: 's/A1', kind: 'grill', file: draft });
  assert.equal(r.result.isError, false, r.result.content[0].text);
  await settled();
  assert.match(r.result.content[0].text, /"Brief for grill round 1" added to its notes/);
  assert.deepEqual(asked.map((a) => a.kind), ['claude'], 'the brief asks for its planner');
}));

// docs/adr/2026-12-08-1638-any-session-reads-the-boards-and-files-through-the-hubs-mcp-endpoint.md
test("the reader role reads, lists the board's tasks and waits as resources, and acts as an external session", (t) => withBoard(t, async ({ rpc, call }) => {
  const { body: tools } = await rpc('reader', 'tools/list', {});
  assert.deepEqual(tools.result.tools.map((tool) => tool.name).sort(), ['item_thread', 'waits']);
  assert.ok(tools.result.tools.every((tool) => tool.annotations.readOnlyHint), 'every reader tool only reads');
  const { body: listed } = await rpc('reader', 'resources/list', {});
  assert.deepEqual(listed.result.resources.map((r) => [r.uri, r.name]), [[`kickflip://${route}/waits`, 'waits'], [`kickflip://${route}/s/A1`, 's/A1 One']]);
  const { body: others } = await rpc('builder', 'resources/list', {});
  assert.deepEqual(others.result.resources.map((r) => r.uri), [`kickflip://${route}/waits`], "a launched agent's list stays the waits alone");
  const read = await call('reader', 'item_thread', { key: 's/A1' });
  assert.match(read.result.content[0].text, /Make it blue/);
  const writes = await call('reader', 'thread', { key: 's/A1', text: 'x' });
  assert.match(writes.error.message, /no tool thread for the reader role/);
  const run = encodeURIComponent(JSON.stringify({ key: 's/A1', agent: 'main', label: 'Builder' }));
  const { status } = await rpc(`reader?run=${run}`, 'ping', {});
  assert.equal(status, 400, 'a reader is never a launched run');
}));

test("an external session's read writes nothing: the owner's words stay waiting, and an archived task stays archived", (t) => withBoard(t, async ({ call }) => {
  fs.appendFileSync(path.join(site, 'data', 'events.jsonl'), JSON.stringify({ id: 'e2', ts: '2026-12-05T11:00:00.000Z', kind: 'item-message', data: { key: 's/A1', text: 'And the border' } }) + '\n');
  const archived = { cards: [{ key: 's/B2', file: 's', item: { id: 'B2', title: 'Two', lane: 'done' }, questions: [] }] };
  fs.writeFileSync(path.join(site, 'data', 'done-archive.json'), JSON.stringify(archived));
  const deliveredFile = path.join(site, 'data', 'delivered.json');
  const delivered = () => (fs.existsSync(deliveredFile) ? JSON.parse(fs.readFileSync(deliveredFile, 'utf8')).events?.e2 : undefined);
  const read = await call('reader', 'item_thread', { key: 's/A1' });
  assert.match(read.result.content[0].text, /And the border/);
  assert.equal(delivered(), undefined, "the owner's words still wait on the orchestrator");
  assert.equal((await call('reader', 'item_thread', { key: 's/B2' })).result.isError, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(site, 'data', 'items.json'), 'utf8')).items.map((i) => i.id), ['A1'], 'the archived task stays archived');
  await call('builder', 'item_thread', { key: 's/A1' });
  assert.ok(delivered(), "a launched agent's read hands them over, as before");
}));
