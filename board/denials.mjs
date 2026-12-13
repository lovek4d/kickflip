// docs/adr/2026-12-07-0430-auto-mode-denials-show-red-on-the-card.md
// Auto mode's denials of any tool's call (Bash, a board MCP tool, Edit, WebFetch…), from the PermissionDenied hook every
// session the board or the hub launches carries. Each shows as one red line on the card and goes in the board's audit
// log: a headless agent's on its own run's row (recordDenial, through permission-denied-hook.mjs), the orchestrator's on
// the card its call named, else the card it acted on this turn, else on no card (noteDenial, through the hub's
// /_hub/permission-denied).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nodeBin } from '../bin/install.mjs';
import { audit, boardAudit } from '../shared/audit.mjs';
import { itemSources, readJSON } from './files.mjs';
import { appendRecord, appendStatus, appendThreadLine, threadFile } from './cards.mjs';
import { readActedOn } from './marks.mjs';
import { turnOf } from './domain.mjs';
import { detailOf, hubText } from './hub-lines.mjs';
import { builderFile } from './runs.mjs';

const here = (file) => path.join(path.dirname(fileURLToPath(import.meta.url)), file);
const HOOK = here('permission-denied-hook.mjs');
const GIT_GUARD = here('builder-git-guard.mjs');
const shellWord = (s) => `'${String(s).replaceAll("'", "'\\''")}'`;

// The settings a headless Claude agent launches with (agents.mjs launchAgent's --settings): the PermissionDenied hook for
// every tool, naming the board's site folder, the card and the agent, so a denial lands on the agent's own run.
const hookOn = (matcher, script, args) => [{ matcher, hooks: [{ type: 'command', command: `"${nodeBin()}" "${script}" ${args.map(shellWord).join(' ')}`, timeout: 15 }] }];
export const denialHookSettings = (site, key, agent) => ({
  hooks: { PermissionDenied: hookOn('*', HOOK, [site, key, agent]) },
});
// Those, and the PreToolUse guard a card's own build also launches with, which refuses git push and git aimed outside its
// worktree and records each refusal the same way (builder-git-guard.mjs).
export const guardedHookSettings = (site, key, agent, worktree) => ({
  hooks: { ...denialHookSettings(site, key, agent).hooks, PreToolUse: hookOn('Bash', GIT_GUARD, [site, key, agent, worktree]) },
});

const wordsOf = (input) => ({ tool: input.tool_name, input: input.tool_input, reason: input.reason });
// A denial on a card is a record on its thread (cards.mjs appendRecord), every one, since each is a call of its own
// however alike; one on no card goes in the board's audit log.
async function auditDenial(site, key, input, more = {}) {
  const entry = { call: 'permission-denied', result: 'denied', reason: input.reason, inputs: { tool: input.tool_name, input: input.tool_input, ...more } };
  if (key) await appendRecord(site, key, entry, { once: false });
  else audit(boardAudit(site), entry);
}

// A headless agent's denial (input, its hook's: auto mode's, or the git guard's with its reason): a red status line on its open run, which folds into the run's row.
export async function recordDenial(site, key, agent, input) {
  const record = await readJSON(await builderFile(site, key, undefined, agent), null);
  const words = wordsOf(input);
  await appendThreadLine(threadFile(site, key), { ts: new Date().toISOString(), who: 'claude', kind: 'status', run: record.started, fault: true, text: hubText('tool-denied', words), detail: detailOf('tool-denied', words) });
  await auditDenial(site, key, input, { agent });
}

// The card the orchestrator's denied call was about: the first <file>/<id> its input names that is a card on the board
// (an MCP tool's key, or a card a Bash command names), else the card it acted on last in its current turn (cards.mjs
// readActedOn, domain.mjs turnOf), else null.
const CARD = /(?<![\w./~-])([\w-]+)\/([\w-]+)(?![\w/.-])/g;
export async function deniedCard(site, input) {
  const sources = await itemSources(site);
  const named = [...JSON.stringify(input.tool_input ?? {}).matchAll(CARD)].filter(([, slug]) => sources.some((s) => s.slug === slug));
  for (const [key, slug, id] of named) {
    const items = (await readJSON(sources.find((s) => s.slug === slug).file, null))?.items ?? [];
    if (items.some((it) => it.id === id)) return key;
  }
  const turn = turnOf(await readJSON(path.join(site, 'data', 'watcher.json'), null));
  const [worked] = Object.entries(await readActedOn(site)).filter(([, at]) => String(at) >= turn).sort((a, b) => String(b[1]).localeCompare(String(a[1])));
  return worked?.[0] ?? null;
}

// The orchestrator's denial: a red fault line on deniedCard's card, carrying the whole call as its detail. → the card,
// or null when none was found.
export async function noteDenial(site, input) {
  const key = await deniedCard(site, input);
  if (key) await appendStatus(site, key, 'tool-denied', wordsOf(input));
  await auditDenial(site, key, input);
  return key;
}
