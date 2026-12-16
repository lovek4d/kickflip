// docs/adr/2026-12-12-2318-every-wait-on-the-orchestrator-pushes-the-owner-once-stalled.md: a wait no card holds (another
// board's question, an overnight triage, an event's) and a passed-over card's push as a card's does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { tempDir } from '../shared/temp-dir.mjs';
import { pushStalled } from './stalled-pushes.mjs';

const nodeOut = async (args, env) => (await promisify(execFile)(process.execPath, args, { env })).stdout;
const flag = (call, name) => (call.includes(`--${name}`) ? call[call.indexOf(`--${name}`) + 1] : undefined);

test("each wait on the orchestrator that no card holds pushes once after the minutes set, and none while the board's not-listening push covers it", async () => {
  const dir = fs.realpathSync(tempDir('board-stalled-waits-'));
  const at = path.join(dir, 'site');
  const data = path.join(at, 'data');
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(at, 'board.json'), JSON.stringify({ title: 'Stalled board', items: 'data/items.json', slug: 'i' }));
  const t0 = '2026-12-05T10:00:00.000Z';
  const event = (id, kind, more) => `${JSON.stringify({ id, ts: t0, kind, data: more })}\n`;
  fs.writeFileSync(path.join(data, 'events.jsonl'), [
    event('etriage', 'overnight-triage', { date: '2026-12-05', task: 'i/T-1', cards: [] }),
    event('eask', 'board-ask', { text: 'How long does a request wait?', from: { route: 'ios', title: 'iOS', ref: 'T-3' } }),
    event('eslack', 'slack-question', { reviewer: 'Ann', from: 'reviewer', answer: true }),
    event('ereview', 'pr-review', { pr: 12, head: 'aaa', title: 'Fix limiter' }),
  ].join(''));
  fs.writeFileSync(path.join(data, 'incoming.json'), JSON.stringify({ repo: 'o/r', prs: [{ number: 12, title: 'Fix limiter', head: 'aaa' }] }));
  fs.writeFileSync(path.join(data, 'items.json'), JSON.stringify({ items: [] }));
  fs.mkdirSync(path.join(dir, '.claude', 'kickflip'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude', 'kickflip', 'settings.json'), JSON.stringify({ pushMinutes: 30 }));
  fs.writeFileSync(path.join(dir, 'push-stub.mjs'), "import fs from 'node:fs'; fs.appendFileSync(process.env.STUB_CALLS, JSON.stringify(process.argv.slice(3)) + '\\n'); console.log('sent');");
  const calls = path.join(dir, 'push-calls.jsonl');
  const deaf = path.join(dir, '.claude', 'kickflip', 'deaf-state.json');
  const server = path.join(path.dirname(fileURLToPath(import.meta.url)), 'server.mjs');
  try {
    const stdout = await nodeOut(['--input-type=module', '-e', `
      import fs from 'node:fs';
      import { mock } from 'node:test';
      mock.timers.enable({ apis: ['Date'], now: Date.parse(${JSON.stringify(t0)}) + 60000 });
      const data = ${JSON.stringify(data)};
      const state = () => JSON.parse(fs.readFileSync(data + '/stalled-pushes.json', 'utf8'));
      const pushes = () => (fs.existsSync(${JSON.stringify(calls)}) ? fs.readFileSync(${JSON.stringify(calls)}, 'utf8').trim().split('\\n').map((l) => JSON.parse(l)) : [])
        .filter((c) => c.join(' ').includes('stalled-'));
      const { startServer } = await import(${JSON.stringify(server)});
      const board = await startServer({ site: ${JSON.stringify(at)}, signedIn: () => true });
      const add = async (line) => { fs.appendFileSync(data + '/events.jsonl', line); board.changed(data + '/events.jsonl'); await board.settled(); };
      const nudge = async () => { board.changed(data + '/items.json'); await board.settled(); };
      await board.settled();
      mock.timers.tick(15 * 60000);
      await nudge();
      if (pushes().length) throw new Error('pushed before the minutes set');
      mock.timers.tick(15 * 60000);
      await nudge();
      const first = pushes();
      mock.timers.tick(15 * 60000);
      await nudge();
      const again = pushes().length;
      fs.mkdirSync(${JSON.stringify(path.dirname(deaf))}, { recursive: true });
      fs.writeFileSync(${JSON.stringify(deaf)}, JSON.stringify({ site: { at: ${JSON.stringify(t0)}, since: ${JSON.stringify(t0)} } }));
      await add(${JSON.stringify(event('eask2', 'board-ask', { text: 'And a slow one?', from: { route: 'ios', title: 'iOS' } }))});
      const covered = pushes().length;
      await add(${JSON.stringify(event('eanswer', 'board-ask-answered', { id: 'eask', text: 'A while.' }))});
      console.log(JSON.stringify({ first, again, covered, state: Object.keys(state()).sort() }));
      process.exit(0);
    `], { ...process.env, KICKFLIP_CLAUDE: 'true', KICKFLIP_CODEX: 'true', HOME: dir, PREFIX: '', KICKFLIP_PUSH_CMD: JSON.stringify([process.execPath, path.join(dir, 'push-stub.mjs'), 'push']), STUB_CALLS: calls });
    const out = JSON.parse(stdout.trim().split('\n').at(-1));
    const sent = out.first.map((c) => [flag(c, 'tag'), flag(c, 'title'), flag(c, 'body'), flag(c, 'url')]).sort((a, b) => a[0].localeCompare(b[0]));
    assert.deepEqual(sent, [
      ['stalled-eask', '/ios · T-3 stalled for 30 minutes', 'How long does a request wait?', '/site/'],
      ['stalled-ereview', 'PR #12 stalled for 30 minutes', 'Review asked on PR #12 Fix limiter', '/site/#review=12'],
      ['stalled-eslack', 'Slack · Ann stalled for 30 minutes', 'Ann wrote in Ann\'s Slack review thread', '/site/'],
      ['stalled-etriage', '2026-12-05 stalled for 30 minutes', 'Overnight triage 2026-12-05', '/site/'],
    ]);
    assert.equal(out.again, 4, 'each once');
    assert.equal(out.covered, 4, 'the deaf board pushed nothing more');
    assert.deepEqual(out.state, ['eask2', 'ereview', 'eslack', 'etriage'], 'the answered question left; the covered one is recorded unpushed');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a passed-over card\'s stalled wait pushes, opening its card', async () => {
  const data = tempDir('board-stalled-passed-');
  fs.writeFileSync(path.join(data, 'stalled-pushes.json'), '{}');
  const sent = [];
  const wait = { key: 'i/R1', ref: 'R1', title: 'Ready R1', kind: 'passed-over', since: '2026-12-05T10:00:00.000Z', picked: null };
  await pushStalled([wait], { data, home: data, route: 'stalled-test-board', now: new Date('2026-12-05T10:15:00.000Z'), items: [{ key: 'i/R1' }], send: async (push) => sent.push(push) });
  assert.deepEqual(sent.map((p) => [p.tag, p.title, p.url]), [['stalled-i/R1', 'R1 stalled for 15 minutes', '/stalled-test-board/#selectedCard=i%2FR1']]);
});
