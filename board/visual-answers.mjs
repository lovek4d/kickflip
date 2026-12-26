// [Any agent delivers a page, and Visual asks the orchestrator to show it](../docs/adr/2026-12-25-2200-any-agent-delivers-a-page-and-visual-asks-the-orchestrator-to-show-it.md)
// The owner's Visual tap on a card, and what answers it. What was shown stores the requests it answers,
// visual_requests on a page's or image's thread line and on each image of a reply; a picture with none came unasked.
import { VISUAL } from './agent-kinds.mjs';
import { actorNow } from './actor.mjs';
import { STAGED_PHASES } from './briefs-due.mjs';
import { VISUAL_PAGE } from './checks.mjs';
import { readItem } from './done-archive.mjs';
import { editItem } from './edit-item.mjs';
import { handsBack } from './hand-back.mjs';
import { builderFile, readRecord } from './runs.mjs';
import { moveTodo } from './todo-phase.mjs';
import { requestVisual } from './visual-requests.mjs';

/** @typedef {import('./stored.d.ts').VisualRequest} VisualRequest */
/** @typedef {{kind?: string, who?: string, via?: string, files?: unknown[], link?: string}} Shown */

// The owner's Visual tap, event id, on an open card: a staged or ready one goes back to its conversation
// (docs/adr/2026-12-24-1410-a-message-never-moves-a-staged-or-ready-task.md).
/** @param {string} site @param {string} key @param {string} id @param {Omit<VisualRequest, 'id' | 'at'>} ask */
export const askVisual = (site, key, id, ask) => editItem(site, key, (item) => {
  if (STAGED_PHASES.includes(item.phase)) moveTodo(item, 'discussing');
  requestVisual(item, { id, at: new Date().toISOString(), ...ask });
});

// Whether what is written is a page, or a message of the board's own agents with an image or a link to a page. One
// brought in from elsewhere (via) shows nothing.
const shows = (/** @type {Shown} */ { kind, who, via, files, link }) => kind === VISUAL
  || (!kind && who === 'claude' && via === undefined && Boolean(files?.length || VISUAL_PAGE.test(String(link ?? '').replace(/[?#].*$/, ''))));
// The ids of the requests on card key that a picture shown now answers: every one for the orchestrator's, and for a
// reader's those its brief took.
async function answeredNow(site, key) {
  const requests = (await readItem(site, key)).item.visual_requests ?? [];
  const { role, run } = actorNow();
  if (role === 'orchestrator') return requests.map((r) => r.id);
  if (!requests.length || run?.key !== key) return [];
  const briefed = (await readRecord(await builderFile(site, key, undefined, run.agent)))?.brief?.brief?.at;
  return requests.filter((r) => r.readers?.includes(briefed)).map((r) => r.id);
}
// A picture from the orchestrator answers them, and from a reader briefed for them whatever it hands back does
// (hand-back.mjs).
// Writes shown on card key with write, given the requests it answers to store with it, which then wait no longer.
// → write's answer
/** @template T @param {string} site @param {string | undefined} key @param {Shown} shown @param {(answers: {visual_requests?: string[]}) => Promise<T>} write */
export async function showing(site, key, shown, write) {
  const answers = shows(shown) || (actorNow().run && handsBack(shown));
  const ids = key && !key.startsWith('ask:') && answers ? await answeredNow(site, key) : [];
  if (!ids.length) return write({});
  const written = await write({ visual_requests: ids });
  await editItem(site, key, (item) => {
    const left = (item.visual_requests ?? []).filter((r) => !ids.includes(r.id));
    if (left.length) item.visual_requests = left; else delete item.visual_requests;
  });
  return written;
}
