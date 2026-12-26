#!/usr/bin/env node
// A Claude Code Stop hook for a session that owns a board in the manifest. It blocks the turn from ending while that
// board has no live watcher, naming the command that relaunches it, while an owner request there is unread, naming each
// and inbox read, while a message there reads Working on it with no answer, naming each, while the task the
// orchestrator took up has no answer from it, or while a Todo task it wrote on this turn owes nobody anything, naming
// each (its board server's /api/working). Claude Code sets stop_hook_active
// while a Stop hook keeps the turn going, so it blocks at most once a turn and a session whose Bash is broken can't
// loop. A turn it lets end holds no task any more, so a line posted with --keep stops reading working…
// (docs/adr/2026-12-24-0246-the-orchestrators-line-on-a-longer-job-reads-working-until-its-answer.md).
// Any error lets the turn end (docs/adr/2026-12-23-0905-a-turn-never-ends-on-a-task-left-owing-nobody.md,
// docs/adr/2026-12-21-0810-every-card-the-orchestrator-takes-up-is-answered-before-it-moves-on.md,
// docs/adr/2026-11-02-2044-the-cli-and-board-server-do-the-boards-housekeeping.md,
// docs/adr/2026-11-03-0003-the-board-records-what-it-knows-and-commands-make-the-rule-calls.md).
import fs from 'node:fs';

process.stdout.on('error', () => {});

const NOTHING = { working: [], unread: [], topic: null, leftIdle: [] };
async function owedOn(board) {
  try {
    const r = await fetch(`http://127.0.0.1:${board.port}/api/working`, { signal: AbortSignal.timeout(3000) });
    return r.ok ? { ...NOTHING, ...await r.json() } : NOTHING;
  } catch { return NOTHING; }
}

// Why the turn of the session input names can't end yet on the boards it owns, each with what to do.
async function reasonsOf(input, owned) {
  const { watcherRunning } = await import('../../hub/boards.mjs');
  const { watcherCommand } = await import('../../bin/install.mjs');
  // A watcher launched as a background task this turn may not have written data/watcher.json yet. Claude Code lists
  // only in-flight tasks in background_tasks.
  const tasks = Array.isArray(input.background_tasks) ? input.background_tasks : [];
  const launched = (route) => tasks.some((t) => typeof t?.command === 'string'
    && new RegExp(`wait-events\\.mjs['"]?\\s+['"]?${route}['"]?\\s`).test(`${t.command} `));
  const silent = [];
  for (const b of owned) if (!launched(b.route) && !await watcherRunning(b.dir, Date.now(), { grace: 0 })) silent.push(b);
  const reasons = [];
  if (silent.length) {
    const steps = silent.map((b) => `/${b.route}: ${watcherCommand(b.route, input.session_id)}`);
    reasons.push(`Your board has no watcher, so its events wait unheard. Relaunch it as a background Bash task, never with &, then end your turn: ${steps.join('; ')}`);
  }
  const boards = await Promise.all(owned.map(async (b) => ({ route: b.route, ...(await owedOn(b)) })));
  const unread = boards.flatMap((b) => b.unread.map((w) => `/${b.route} ${w.ref} ${w.kind === 'intake' ? 'ask' : 'reply'}`));
  if (unread.length) reasons.push(`These requests are unread: ${unread.join('; ')}. Run board.mjs inbox read to take them in, then end your turn.`);
  const owed = boards.flatMap((b) => b.working.map((w) => `/${b.route} ${w.kind} ${w.id}${w.card ? ` on ${w.card}` : ''}`));
  if (owed.length) reasons.push(`These read Working on it with no answer: ${owed.join('; ')}. Answer each with board.mjs reply or a thread line on its task, even a short "Looking into it" while an agent works, then end your turn.`);
  const topics = boards.filter((b) => b.topic).map((b) => `/${b.route} ${b.topic.ref} (${b.topic.key})`);
  if (topics.length) reasons.push(`You took up a task and gave it no answer: ${topics.join('; ')}. Post a thread line, reply or item brief on it, even "waiting on the test, more after", then end your turn.`);
  const idle = boards.flatMap((b) => b.leftIdle.map((t) => `/${b.route} ${t.ref} (${t.key})`));
  if (idle.length) reasons.push(`You wrote on these Todo tasks and left them owing nobody anything, so nothing brings them back: ${idle.join('; ')}. Give each its next step: ask for Start or Done (thread <key> --text "<why>" --implement or --close), ask a question, block it, or brief an agent, then end your turn.`);
  return reasons;
}

try {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  if (input.hook_event_name === 'Stop' && typeof input.session_id === 'string' && input.session_id) {
    const { listBoards } = await import('../../hub/boards.mjs');
    const owned = listBoards().filter((b) => b.owner?.session === input.session_id);
    const reasons = input.stop_hook_active ? [] : await reasonsOf(input, owned);
    if (reasons.length) console.log(JSON.stringify({ decision: 'block', reason: reasons.join(' ') }));
    else if (owned.length) {
      const { releaseKept } = await import('../../board/topic.mjs');
      await Promise.all(owned.map((b) => releaseKept(b.dir)));
    }
  }
} catch {}
process.exitCode = 0;
