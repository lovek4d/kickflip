import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startBoard } from '../shared/start-board.mjs';
import { answerHubMcp, HUB_MCP_NAME } from './mcp-hub.mjs';
import { ROUTE_QUEUE } from './router.mjs';
import { fakeLinear, linearWorld } from '../shared/test-helpers.mjs';
import { linearClient } from '../tickets/linear.mjs';
import { githubSignOffLine } from './slack.mjs';

// docs/adr/2026-12-08-1638-any-session-reads-the-boards-and-files-through-the-hubs-mcp-endpoint.md
// The hub's MCP endpoint for a session the board never launched: it reads every board through that board's reader role,
// and files only through the hub's router.
process.env.KICKFLIP_HUB_PORT = '1';
process.env.KICKFLIP_RENDER_CHECK = 'off';

async function board(t, route, title, items) {
  const site = path.join(home, '.claude', 'kickflip', 'sites', route);
  fs.rmSync(site, { recursive: true, force: true });
  fs.mkdirSync(path.join(site, 'data', 'threads'), { recursive: true });
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title, items: 'data/items.json', slug: 's' }));
  fs.writeFileSync(path.join(site, 'data', 'items.json'), JSON.stringify({ items }));
  fs.writeFileSync(path.join(site, 'data', 'owner.json'), '{"items":[]}');
  fs.writeFileSync(path.join(site, 'data', 'threads', 's__A1.jsonl'), JSON.stringify({ ts: '2026-12-05T10:00:00.000Z', who: 'love', text: `Make ${route} blue` }) + '\n');
  const b = await startBoard(t, { site });
  await b.settled();
  return { route, title, port: b.server.address().port };
}

async function withHub(t, run) {
  fs.rmSync(ROUTE_QUEUE, { force: true });
  const boards = [await board(t, 'shop', 'Shop', [{ id: 'A1', title: 'Basket', lane: 'todo' }]), await board(t, 'lab', 'Lab', [{ id: 'A1', title: 'Beaker', lane: 'done' }])];
  const drained = [];
  let n = 0;
  const rpc = async (method, params) => answerHubMcp({ jsonrpc: '2.0', id: ++n, method, params }, { boards: () => boards, drain: () => { drained.push(true); } });
  const call = async (name, args) => (await rpc('tools/call', { name, arguments: args })).result;
  await run({ rpc, call, drained });
}

test('initialize names the hub server, not the boards\' own kickflip, and offers tools and resources', (t) => withHub(t, async ({ rpc }) => {
  const { result } = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
  assert.equal(result.serverInfo.name, HUB_MCP_NAME);
  assert.notEqual(HUB_MCP_NAME, 'kickflip');
  assert.ok(result.capabilities.tools && result.capabilities.resources);
  assert.equal(result.protocolVersion, '2025-06-18');
}));

test("the tools are boards, file, the ticket subscription tools and each reader tool taking the board's route; only file and the ticket tools write", (t) => withHub(t, async ({ rpc }) => {
  const { result } = await rpc('tools/list', {});
  const byName = Object.fromEntries(result.tools.map((tool) => [tool.name, tool]));
  assert.deepEqual(Object.keys(byName).sort(), ['boards', 'file', 'item_thread', 'ticket_comment', 'tickets_list', 'tickets_show', 'tickets_subscribe', 'tickets_unsubscribe', 'waits']);
  assert.deepEqual(byName.item_thread.inputSchema.required, ['route', 'key']);
  assert.deepEqual(Object.keys(byName.file.inputSchema.properties), ['text'], 'file names no board: the router picks it');
  assert.deepEqual(byName.ticket_comment.inputSchema.required, ['session', 'ticket', 'text']);
  assert.deepEqual(result.tools.filter((tool) => !tool.annotations.readOnlyHint).map((tool) => tool.name), ['file', 'tickets_subscribe', 'tickets_unsubscribe', 'ticket_comment']);
}));

// docs/adr/2026-12-09-0130-any-session-subscribes-to-a-linear-project-or-ticket.md
test('a session follows and drops a Linear ticket, lists it, and comments on it through the hub; with no Linear key each refuses', async () => {
  const world = linearWorld();
  const linear = fakeLinear(world);
  world.issues['ENG-7'] = { team: 'ENG', project: 'proj-audit', state: 's-todo', assignee: null };
  let client = linearClient(world.key, { fetch: linear.fetch });
  let n = 0;
  const call = async (name, args) => (await answerHubMcp({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name, arguments: args } }, { boards: () => [], drain: () => {}, linear: () => client })).result;
  const text = async (name, args) => { const r = await call(name, args); return `${r.isError ? 'error: ' : ''}${r.content[0].text}`; };
  assert.equal(await text('tickets_list', { session: 's-mcp' }), 'you follow nothing');
  assert.equal(await text('tickets_subscribe', { session: 's-mcp', ticket: 'ENG-7' }), 'you follow ENG-7');
  assert.equal(await text('tickets_subscribe', { session: 's-mcp', ticket: 'ENG-404' }), 'error: Linear has no ticket ENG-404');
  assert.equal(await text('tickets_subscribe', { session: 's-mcp', team: 'ENG', project: 'Backend Audit' }), 'you follow ENG-7, ENG/Backend Audit');
  assert.equal(await text('tickets_subscribe', { ticket: 'ENG-7' }), 'error: tickets_subscribe needs session');
  assert.match(await text('ticket_comment', { session: 's-mcp', ticket: 'ENG-7', text: 'On it.' }), /^posted on ENG-7: comment [0-9a-f-]{36}$/);
  assert.match(await text('tickets_show', { session: 's-mcp', ticket: 'ENG-7' }), /^ENG-7: ENG-7\nTodo · unassigned · https:\/\/linear\.app\/acme\/issue\/ENG-7\n/);
  assert.deepEqual(world.issues['ENG-7'].comments, [`On it.\n\n${githubSignOffLine()}`]);
  assert.equal(await text('tickets_unsubscribe', { session: 's-mcp', team: 'ENG', project: 'backend audit' }), 'you follow ENG-7');
  assert.equal(await text('tickets_unsubscribe', { session: 's-mcp', ticket: 'ENG-7' }), 'you follow nothing');
  client = null;
  assert.match(await text('tickets_subscribe', { session: 's-mcp', ticket: 'ENG-7' }), /^error: the hub has no working Linear key/);
});

// docs/adr/2026-12-09-0152-github-issues-join-the-ticket-feed.md
test('a session follows a GitHub repo and issue and comments on one through the hub, with no Linear key', async () => {
  const posted = [];
  const github = {
    repo: async (repo) => repo === 'o/r',
    issue: async (repo, n) => (repo === 'o/r' && n === 3 ? {} : null),
    comment: async (repo, n, body) => { posted.push([repo, n, body]); return '77'; },
  };
  let n = 0;
  const text = async (name, args) => {
    const r = (await answerHubMcp({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name, arguments: args } }, { boards: () => [], drain: () => {}, linear: () => null, github })).result;
    return `${r.isError ? 'error: ' : ''}${r.content[0].text}`;
  };
  assert.equal(await text('tickets_subscribe', { session: 's-gh', repo: 'O/R' }), 'you follow o/r');
  assert.equal(await text('tickets_subscribe', { session: 's-gh', ticket: 'o/r#3' }), 'you follow o/r, o/r#3');
  assert.equal(await text('tickets_subscribe', { session: 's-gh', ticket: 'o/r#9' }), "error: GitHub has no issue o/r#9, or gh can't read it");
  assert.match(await text('tickets_subscribe', { session: 's-gh', ticket: 'ENG-7' }), /^error: the hub has no working Linear key/);
  assert.equal(await text('ticket_comment', { session: 's-gh', ticket: 'o/r#3', text: 'On it.' }), 'posted on o/r#3: comment 77');
  assert.equal(posted.length, 1);
  assert.equal(await text('tickets_unsubscribe', { session: 's-gh', repo: 'o/r' }), 'you follow o/r#3');
  assert.equal(await text('tickets_unsubscribe', { session: 's-gh', ticket: 'o/r#3' }), 'you follow nothing');
});

test("a read names its board's route and runs on that board as a reader", (t) => withHub(t, async ({ call }) => {
  assert.match((await call('boards', {})).content[0].text, /^shop: Shop\nlab: Lab$/);
  const shop = await call('item_thread', { route: 'shop', key: 's/A1' });
  assert.equal(shop.isError, false);
  assert.match(shop.content[0].text, /Make shop blue/);
  assert.match((await call('item_thread', { route: 'lab', key: 's/A1' })).content[0].text, /Make lab blue/);
  assert.match((await call('waits', { route: 'lab' })).content[0].text, /nothing waits/);
  const nowhere = await call('item_thread', { route: 'nope', key: 's/A1' });
  assert.equal(nowhere.isError, true);
  assert.match(nowhere.content[0].text, /no board \/nope: the boards are shop, lab/);
  const unrouted = await call('item_thread', { key: 's/A1' });
  assert.equal(unrouted.isError, true);
  assert.match(unrouted.content[0].text, /route/);
}));

test("the resources are every board's tasks and waits, and a read goes to the board its address names", (t) => withHub(t, async ({ rpc }) => {
  const { result: listed } = await rpc('resources/list', {});
  assert.deepEqual(listed.resources.map((r) => r.uri), ['kickflip://shop/waits', 'kickflip://shop/s/A1', 'kickflip://lab/waits', 'kickflip://lab/s/A1']);
  const { result: templates } = await rpc('resources/templates/list', {});
  assert.ok(templates.resourceTemplates.some((r) => r.uriTemplate === 'kickflip://{route}/{file}/{id}/thread'));
  const { result: read } = await rpc('resources/read', { uri: 'kickflip://lab/s/A1' });
  assert.equal(JSON.parse(read.contents[0].text).title, 'Beaker');
  const { result: thread } = await rpc('resources/read', { uri: 'kickflip://shop/s/A1/thread' });
  assert.match(thread.contents[0].text, /Make shop blue/);
  const missing = await rpc('resources/read', { uri: 'kickflip://nope/s/A1' });
  assert.match(missing.error.message, /no board \/nope/);
}));

test('file hands the words to the hub\'s router as an external session\'s, and takes nothing else', (t) => withHub(t, async ({ call, drained }) => {
  const filed = await call('file', { text: '  The basket total is wrong  ' });
  assert.equal(filed.isError, false);
  assert.match(filed.content[0].text, /router/);
  const [queued] = JSON.parse(fs.readFileSync(ROUTE_QUEUE, 'utf8')).queue;
  assert.equal(queued.text, 'The basket total is wrong');
  assert.deepEqual(queued.from, { via: 'external', by: 'External session' });
  assert.equal(drained.length, 1, 'the router runs at once');
  const named = await call('file', { text: 'x', route: 'shop' });
  assert.equal(named.isError, true);
  assert.match(named.content[0].text, /file takes no route/);
  assert.equal((await call('file', { text: '   ' })).isError, true);
}));

test('a tool no attached session has is refused as the call\'s error', (t) => withHub(t, async ({ rpc }) => {
  const { error } = await rpc('tools/call', { name: 'thread', arguments: { route: 'shop', key: 's/A1', text: 'x' } });
  assert.equal(error.code, -32602);
  assert.match(error.message, /no tool thread/);
}));
