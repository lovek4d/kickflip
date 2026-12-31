// [Text that arrives in pieces is decoded as one](../docs/adr/2026-12-26-1945-text-that-arrives-in-pieces-is-decoded-as-one.md)
// What is read from a pipe here is more than one read can hold, so a character is always cut: after one odd byte every
// read of an even length ends inside a four-byte emoji.
import './scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { tempDir } from './temp-dir.mjs';
import { boardListening, freePorts } from './test-helpers.mjs';
import { at, lines, site, write } from '../board/board-fixture.mjs';
import { probeSkills } from '../board/skills.mjs';
import { runRepo } from '../hub/repos.mjs';
import { runClaude } from '../hub/sessions.mjs';
import { TOO_LONG } from './request-body.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const LONG = `a${'😀'.repeat(100_000)}`;
// Compared by eye-sized parts, so a failure doesn't print the whole text.
const whole = (got, want = LONG) => {
  assert.ok(!got.includes('\uFFFD'), 'a character was cut in two');
  assert.ok(got === want, `${got.length} characters, not the ${want.length} sent`);
};
// A stand-in for claude running body, a script of node's. → its path
function fakeClaude(body) {
  const bin = path.join(tempDir('split-claude-'), 'claude');
  fs.writeFileSync(bin, `#!${process.execPath}\n${body}\n`, { mode: 0o755 });
  return bin;
}

// JSON with a space before it where that is what puts its first emoji on an odd byte.
const odd = (value) => {
  const json = JSON.stringify(value);
  return Buffer.from(json).indexOf(Buffer.from('😀')) % 2 ? json : ` ${json}`;
};

// Runs the script file with input on its stdin. → what it printed, once it exits
async function fed(file, args, input, env = {}) {
  const child = spawn(process.execPath, [path.join(ROOT, file), ...args], { env: { ...process.env, ...env } });
  let out = '';
  let err = '';
  child.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
  child.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
  child.stdin.end(input);
  const [code] = await once(child, 'close');
  assert.equal(code, 0, err);
  return out;
}

test("the hub's denial hook hands the hub its input as it was given", async (t) => {
  let got = '';
  const hub = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    got = Buffer.concat(chunks).toString('utf8');
    res.end();
  });
  t.after(() => hub.close());
  await once(hub.listen(0, '127.0.0.1'), 'listening');
  const input = odd({ reason: LONG });
  await fed('hub/permission-denied-hook.mjs', [], input, { KICKFLIP_HUB_PORT: String(/** @type {any} */ (hub.address()).port) });
  whole(got, input);
});

test("a builder's denial and its git guard's refusal keep the call's words", async () => {
  write(at('waves', 'w', 'agents', 'A1@bench.json'), { agent: 'bench', started: '2026-12-26T00:00:00.000Z' });
  const env = { HOME: at('..') };
  const thread = () => fs.readFileSync(site('orch', 'data', 'threads', 'w__A1.jsonl'), 'utf8');
  const denied = { tool_name: 'Bash', tool_input: { command: 'x' }, reason: LONG };
  await fed('board/permission-denied-hook.mjs', [site('orch'), 'w/A1', 'bench'], odd(denied), env);
  assert.ok(thread().includes(LONG), 'the reason is on the line whole');

  const worktree = tempDir('split-worktree-');
  const command = `git -C /outside/${LONG} status`;
  const out = await fed('board/builder-git-guard.mjs', [site('orch'), 'w/A1', 'bench', worktree, 'x'],
    odd({ tool_name: 'Bash', tool_input: { command }, cwd: worktree }), env);
  const reason = JSON.parse(out).hookSpecificOutput.permissionDecisionReason;
  assert.ok(reason.includes(`/outside/${LONG}.`), 'the folder is named whole');
});

// A copy of the starter, as a new site gets it, with its server running. → {dir, port}
async function starterSite(t) {
  const dir = tempDir('split-starter-');
  fs.cpSync(path.join(ROOT, 'starter'), dir, { recursive: true });
  const [port] = await freePorts();
  const server = spawn(process.execPath, [path.join(dir, 'server.mjs')], { env: { ...process.env, PORT: String(port) } });
  t.after(() => server.kill());
  await boardListening(server);
  return { dir, port };
}

test("the starter's site server keeps an event's text as it was sent", async (t) => {
  const { dir, port } = await starterSite(t);
  // The cut is made by hand: the first write ends inside the emoji.
  const bytes = Buffer.from(JSON.stringify({ kind: 'message', text: 'é 😀 é' }));
  const cut = bytes.indexOf(Buffer.from('😀')) + 2;
  const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/_claude/events', headers: { 'content-type': 'application/json' } });
  await new Promise((resolve) => req.write(bytes.subarray(0, cut), resolve));
  // A request sent after that write is answered once the server has read it, so the first piece is read alone.
  await (await fetch(`http://127.0.0.1:${port}/_claude/health`)).text();
  req.end(bytes.subarray(cut));
  const [res] = await once(req, 'response');
  res.resume();
  assert.equal(res.statusCode, 200);
  const [event] = lines(path.join(dir, 'data', 'events.jsonl'));
  assert.equal(event.data.text, 'é 😀 é');
});

test("the starter's site server tells the sender a message is too long", async (t) => {
  const { dir, port } = await starterSite(t);
  const bytes = Buffer.from(JSON.stringify({ kind: 'message', text: 'x'.repeat(4 * 1024 * 1024) }));
  const cut = 128 * 1024; // past the limit, with most of the message still to send
  const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/_claude/events', headers: { 'content-type': 'application/json' } });
  let answered = false;
  const response = once(req, 'response');
  req.once('response', () => { answered = true; });
  await new Promise((resolve) => req.write(bytes.subarray(0, cut), resolve));
  await (await fetch(`http://127.0.0.1:${port}/_claude/health`)).text();
  assert.ok(!answered, 'refused with the rest unread, which cuts the connection');
  req.end(bytes.subarray(cut));
  const [res] = await response;
  assert.equal(res.statusCode, 413);
  assert.deepEqual(JSON.parse(Buffer.concat(await res.toArray()).toString()), { error: TOO_LONG });
  assert.ok(!fs.existsSync(path.join(dir, 'data', 'events.jsonl')), 'nothing was recorded');
});

// A script that prints a long text on stdout, and on stderr too.
const PRINTS = `for (const out of [process.stdout, process.stderr]) out.write('a' + '😀'.repeat(100_000));`;

test("a command's output is read whole, on both pipes", async () => {
  const r = await runRepo(process.execPath, ['-e', PRINTS]);
  whole(r.stdout);
  whole(r.stderr);
});

test("claude's output is read whole, on both pipes", async (t) => {
  const was = process.env.KICKFLIP_CLAUDE;
  process.env.KICKFLIP_CLAUDE = fakeClaude(PRINTS);
  t.after(() => { process.env.KICKFLIP_CLAUDE = was; });
  const r = await runClaude([], { cwd: tempDir('split-cwd-'), cutoff: undefined, settle: 5000 });
  whole(r.stdout);
  whole(r.stderr);
});

test("a skill's name in a long listing is read whole", async () => {
  const init = `JSON.stringify({ type: 'system', subtype: 'init', skills: ['a' + '😀'.repeat(100_000)] })`;
  // It stays, as claude does past its init event, until the probe stops it.
  const bin = fakeClaude(`process.stdout.write(${init} + '\\n');\nsetTimeout(() => {}, 30_000);`);
  const [name] = await probeSkills(tempDir('split-cwd-'), { bin });
  whole(name);
});
