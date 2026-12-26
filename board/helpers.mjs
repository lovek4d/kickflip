// docs/adr/2026-11-06-0425-the-implementer-limit-counts-agents-and-a-card-spawns-helpers.md
// A helper's spawner's commands: agent launch asks for one, agent wait reads its hand-back and agent merge brings in its
// branch. The board server's start of a helper is runs.mjs startHelper.
import { editRecord } from './edit-item.mjs';
import { HELPER } from './agent-kinds.mjs';
import { mergeHelper } from './worktree.mjs';
import { fail, needSite, text } from './checks.mjs';
import { appendStatus, cardName, shownCard } from './cards.mjs';
import { builderFile, cardWorktree, closeRecord, helperName, readRecord, refuseUnforced } from './runs.mjs';
import { pollPause } from './stop-scope.mjs';

// `agent launch <file/id> --name <n> --task <t> [--writes] [--model opus|sonnet]`: any session asks for a helper on an
// open card, which the board server launches headless (server.mjs launchHelpers) at once, on its card's task
// slot (docs/adr/2026-11-13-1126-the-implementer-limit-counts-cards-in-progress.md). Its record,
// agents/<id>@<name>.json, opens requested: {kind: helper, label: name, task, writes, model?, requested}, with no
// start until the server's. --model is a Claude model, refused when the hub's Claude model rules it out; without one
// the server takes builder pick's, as a build does. A helper that writes needs the card's worktree, since its own
// branches from the card's branch. → {lines}
/** @param {any} site @param {string} key @param {{name: string, task: string, writes?: boolean, model?: string}} f */
export async function requestHelper(site, key, { name, task, writes, model }) {
  needSite(site);
  const agent = helperName(name);
  const job = text(task, '--task');
  if (model !== undefined && !['opus', 'sonnet'].includes(model)) fail('--model takes opus or sonnet');
  refuseUnforced(model);
  if ((await shownCard(site, key)).lane === 'done') fail(`${await cardName(site, key)} is Done; a helper needs an active task`);
  const file = await builderFile(site, key, undefined, agent);
  if (writes && !(await cardWorktree(site, key))) fail(`a helper that writes branches from ${key}'s worktree, and the task has none; start its build first, or drop --writes`);
  await editRecord(file, (record) => {
    if (Object.keys(record).length) fail(`${key} already has an agent named ${agent}; pick another --name`);
    Object.assign(record, { label: agent, kind: HELPER, task: job, writes: Boolean(writes), ...(model ? { model } : {}), requested: new Date().toISOString() });
  });
  await appendStatus(site, key, 'helper-asked', { agent, writes });
  return { lines: [`helper ${agent} requested: the board launches it now`, `wait for it with agent wait ${key} --name ${agent}`] };
}

// docs/adr/2026-12-10-1421-agent-wait-closes-a-helper-whose-process-exited.md
// `agent wait <file/id> --name <n> [--agent <spawner>] [--timeout <minutes>]`: blocks until helper name is done, then
// prints its hand-back, and for one that writes its branch to merge. While it waits, the spawner's open record carries
// waits: name, so the spawner doesn't count as running (domain.mjs pullOf idle). It
// gives up after timeout minutes (9, under a Bash tool call's 10), saying what the helper is doing. Once the helper's
// process has gone without its done it closes the helper's record as exited, which agent merge reads as nothing to
// merge, and says so; the closed record no longer reads as the card's silent builder. alive(pid) says whether a process
// runs. It polls every ms, its deadline read off now(). → {lines}
export async function waitHelper(site, key, { name, agent = 'main', timeout = 9, every = 2000, now = Date.now, alive }) {
  needSite(site);
  const minutes = Number(timeout);
  if (!(minutes > 0)) fail('--timeout takes minutes, a number above 0');
  const helperFile = await builderFile(site, key, undefined, helperName(name));
  const spawnerFile = await builderFile(site, key, undefined, agent);
  const mark = async (waits) => {
    const open = (spawner) => spawner?.started && !spawner.done;
    if (!open(await readRecord(spawnerFile))) return;
    await editRecord(spawnerFile, (spawner) => {
      if (!open(spawner)) return;
      if (waits) spawner.waits = waits; else delete spawner.waits;
    });
  };
  const deadline = now() + minutes * 60_000;
  const exited = [`helper ${name}'s process exited without builder done, so it is closed with nothing to merge; do its task yourself`];
  await mark(name);
  try {
    for (;;) {
      const helper = await readRecord(helperFile);
      if (helper?.kind !== HELPER) fail(`${key} has no helper named ${name}`);
      if (helper.done && helper.stopped) return { lines: [`helper ${name} was stopped by the ${helper.stopped.by ?? 'orchestrator'}, so it is closed with nothing to merge; go on without it`] };
      if (helper.exited) return { lines: exited };
      if (helper.done) {
        const tree = helper.writes && helper.worktree ? [`branch ${helper.worktree.branch} in ${helper.worktree.path}: merge it with agent merge ${key} --name ${name}`] : [];
        return { lines: [`helper ${name} done: ${helper.note ?? 'no hand-back'}`, ...tree] };
      }
      // A helper's name is never reused, so the session on its record is its own launch's.
      const pid = helper.session?.pid ?? null;
      if (pid && !alive(pid)) {
        await closeRecord(site, key, { agent: helperName(name), exited: true });
        return { lines: exited };
      }
      if (now() >= deadline) fail(`helper ${name} is still ${helper.started ? 'running' : 'waiting to launch'} after ${minutes} minutes; run agent wait again`);
      // poll: helper-wait
      await pollPause(every);
    }
  } finally {
    await mark(null);
  }
}

// `agent merge <file/id> --name <n>`: brings helper name's branch into the card's worktree (worktree.mjs mergeHelper),
// once agent wait has seen it done. One that exited without its done (waitHelper) has nothing to merge, and its worktree
// stays for its task done by hand. → {lines}
export async function mergeHelperWork(site, key, name) {
  const record = await readRecord(await builderFile(site, key, undefined, helperName(name)));
  if (record?.kind !== HELPER) fail(`${key} has no helper named ${name}`);
  if (!record.done) fail(`helper ${name} is still open; run agent wait ${key} --name ${name} first`);
  if (record.exited) return { lines: [`helper ${name} exited without builder done, so there is nothing to merge${record.worktree ? `; its worktree stays at ${record.worktree.path}` : ''}`] };
  if (!record.writes || !record.worktree) fail(`helper ${name} writes no code, so there is nothing to merge`);
  const tree = await cardWorktree(site, key);
  if (!tree) fail(`${key} has no worktree to merge helper ${name} into`);
  return mergeHelper(tree, record.worktree, await cardName(site, key));
}
