// A request a task's builder, planner or land files as an ask on its own board: item add --ask --by builder|planner, and
// main's fix (finish.mjs mainFix).
import { ASK_REQUESTS } from './agent-kinds.mjs';
import { appendEvent } from '../hub/boards.mjs';
import { fileAsk } from './asks.mjs';
import { fail, needSite, text } from './checks.mjs';
import { boardRepoOf, boardTarget } from './settings.mjs';
import { loadItemFile, cardName, askCardOf, depKey, depList, parentKey, relatedKeys, refuseUnborn, replyFirst, unlinkedNames, refuseUnplaced } from './cards.mjs';

// [A task nobody asked for by hand arrives in Todo as Triaging](../docs/adr/2026-12-18-1430-a-task-nobody-asked-for-by-hand-arrives-in-todo-as-triaging.md)
// The task it becomes is Triaging, in Todo, until the orchestrator sorts it. The ask event carries asked {by, key, ref},
// the task (source) and which of its agents asked, which opens its thread (domain.mjs askedLine); request, the agent it
// asks for (askItemOf); file, the item file its card goes in; and links {parent?, via?, related?, deps?, before?}, as
// keys, which its card is born with (askLinks): source is its Parent, or for a land, whose fix is no follow-up of it, a
// related task. Every link is checked before the event is written. Filed at once, as handoff files on a board that may
// be down. → its card's key.
// docs/adr/2026-12-31-2248-the-board-links-the-tasks-a-filed-tasks-words-name.md: it is Related to each task its request
// names that no other link holds.
export const ASKERS = ['builder', 'planner'];
/**
 * @param {string} site
 * @param {string} file
 * @param {{ text?: string, request?: string, by: string, source?: string, relate?: string, deps?: string, before?: string, replyOn?: string }} ask
 * @param {object} [options]
 */
export async function askItem(site, file, { text: asking, request, by, source, relate, deps, before, replyOn }, options) {
  needSite(site);
  if (file.includes('/')) fail(`item add --ask files a task keyed by the board's next number; pass the item file alone, ${file.split('/')[0]}`);
  const words = text(asking, '--ask');
  if (request !== undefined && !ASK_REQUESTS.includes(request)) fail(`--request takes ${ASK_REQUESTS.join(', ')}`);
  if (source === undefined) fail(`--by ${by} names the task whose ${by} asked: pass --parent <that task>`);
  await loadItemFile(site, file);
  const key = await parentKey(site, file, null, source) || fail('--parent takes a task, such as <file>/<id>');
  const links = by === 'land' ? { related: [key] } : { parent: key, via: 'from' };
  const related = [...links.related || [], ...relate === undefined ? [] : await relatedKeys(site, file, relate, '--relate')].filter((r) => r !== links.parent);
  if (related.length) links.related = [...new Set(related)];
  if (deps !== undefined) links.deps = (await depList(site, file, deps)).map((d) => depKey(file, d));
  if (before !== undefined) links.before = (await depList(site, file, before)).map((d) => depKey(file, d));
  const linked = [key, ...links.related || [], ...links.deps || [], ...links.before || []];
  const byName = await unlinkedNames(site, words, new Set(linked));
  if (byName.length) links.related = [...links.related || [], ...byName];
  linked.push(...byName);
  await refuseUnplaced(site, 'the request', words, { links: linked, ticket: undefined, repo: boardRepoOf(site, (await loadItemFile(site, file)).itemFile), canTicket: false });
  await refuseUnborn(site, words);
  // The reply goes before the ask's event, which a running board may file, and post its link lines, at once.
  await (await replyFirst(site, linked, replyOn))();
  const asked = { by, key, ref: await cardName(site, key) };
  const id = await appendEvent(boardTarget(site), 'ask', { text: words, asked, file, ...(request ? { request } : {}), links });
  // A running board may file it first, as it takes the event.
  return { key: await fileAsk(site, id, undefined, options) || (await askCardOf(site, id)).key, lines: byName.map((k) => `related: ${k}`) };
}
