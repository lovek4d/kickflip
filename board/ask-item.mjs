// item add --ask: a request the orchestrator, or a task's builder or planner, files as an ask on its own board.
import { ASK_REQUESTS } from './agent-kinds.mjs';
import { appendEvent } from '../hub/boards.mjs';
import { fileAsk } from './asks.mjs';
import { fail, needSite, text } from './checks.mjs';
import { boardRepoOf, boardTarget } from './settings.mjs';
import { loadItemFile, loadItem, cardName, askCardOf, depKey, depList, parentKey, relatedKeys, UNSOURCED, SPLIT_NEEDS_PARENT, refuseAskedSplit, refuseUnborn, replyFirst, refuseUnlinked, refuseUnplaced } from './cards.mjs';

// docs/adr/2026-11-16-1100-a-task-the-orchestrator-files-comes-in-as-an-ask-through-new.md
// item add --ask: the orchestrator's plain-text request filed as an ask on its own board, as the owner's New task is,
// so the task it becomes waits in intake and is triaged, investigated and answered like theirs. The ask event carries
// asked {by, key?, ref?}, who asked (the orchestrator, or the builder or planner of the task it comes from), which
// opens its thread (domain.mjs askedLine); request, the agent it asks for (newAskCard); file, the item file its card
// goes in; and links {parent?, via?, related?, deps?, before?}, as keys, which its card is born with (askLinks). Every
// link is checked before the event is written. Filed at once, as handoff files on a board that may be down. → its card's key.
// docs/adr/2026-11-16-1700-a-filed-task-links-where-it-came-from-and-the-tasks-it-names.md: it names where it came from,
// a --parent or a --relate, and links every task its request names. via is split for --split, else from: a task
// filed with a Parent is born from it. dry (item split's check) runs every refusal and writes nothing.
export const ASKERS = ['orchestrator', 'builder', 'planner'];
/**
 * @param {string} site
 * @param {string} file
 * @param {{ text?: string, request?: string, parent?: string, split?: boolean, relate?: string, deps?: string, before?: string, from?: string, by?: string, replyOn?: string, dry?: boolean }} ask
 * @param {object} [options]
 */
export async function askItem(site, file, { text: asking, request, parent, split, relate, deps, before, from, by = 'orchestrator', replyOn, dry = false }, options) {
  needSite(site);
  if (file.includes('/')) fail(`item add --ask files a task keyed by the board's next number; pass the item file alone, ${file.split('/')[0]}`);
  const words = text(asking, '--ask');
  if (request !== undefined && !ASK_REQUESTS.includes(request)) fail(`--request takes ${ASK_REQUESTS.join(', ')}`);
  if (!ASKERS.includes(by)) fail('--by takes orchestrator, builder or planner');
  if (by !== 'orchestrator' && parent === undefined) fail(`--by ${by} names the task whose ${by} asked: pass --parent <that task>`);
  if (split && parent === undefined) fail(SPLIT_NEEDS_PARENT);
  if (from !== undefined && by !== 'orchestrator') fail('--from names the task the orchestrator filed this from; --by builder and --by planner take --parent');
  if (parent === undefined && relate === undefined) fail(`${UNSOURCED}: pass --parent <the task it came from> or --relate <the tasks it touches>`);
  await loadItemFile(site, file);
  const links = {};
  if (parent !== undefined) Object.assign(links, { parent: await parentKey(site, file, null, parent) || fail('--parent takes a task, such as <file>/<id>'), via: split ? 'split' : 'from' });
  if (split) await refuseAskedSplit(site, file, links.parent);
  if (relate !== undefined) links.related = await relatedKeys(site, file, relate, '--relate');
  if (deps !== undefined) links.deps = (await depList(site, file, deps)).map((d) => depKey(file, d));
  if (before !== undefined) links.before = (await depList(site, file, before)).map((d) => depKey(file, d));
  const linked = [links.parent, ...links.related || [], ...links.deps || [], ...links.before || []];
  await refuseUnlinked(site, 'the request', words, linked);
  await refuseUnplaced(site, 'the request', words, { links: linked.filter(Boolean), ticket: undefined, repo: boardRepoOf(site, (await loadItemFile(site, file)).itemFile), canTicket: false });
  await refuseUnborn(site, words);
  const writeReply = await replyFirst(site, linked.filter(Boolean), replyOn);
  if (dry) return { key: undefined, lines: [] };
  // The reply goes before the ask's event, which a running board may file, and post its link lines, at once.
  await writeReply();
  const source = from === undefined ? undefined : depKey(file.split('/')[0], String(from).trim());
  if (source) await loadItem(site, source);
  // --from links the two cards even with no --relate.
  if (source && source !== links.parent && !links.related?.includes(source)) links.related = [...links.related || [], source];
  const asked = by === 'orchestrator' ? { by, ...(source ? { from: source, ref: await cardName(site, source) } : {}) } : { by, key: links.parent, ref: await cardName(site, links.parent) };
  const id = await appendEvent(boardTarget(site), 'ask', { text: words, asked, file, ...(request ? { request } : {}), ...(Object.keys(links).length ? { links } : {}) });
  // A running board may file it first, as it takes the event.
  const key = await fileAsk(site, id, undefined, options) || (await askCardOf(site, id)).key;
  return { key, lines: [] };
}
