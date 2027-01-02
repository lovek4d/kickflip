// [Any agent delivers a page, and Visual asks the orchestrator to show it](../docs/adr/2026-12-25-2200-any-agent-delivers-a-page-and-visual-asks-the-orchestrator-to-show-it.md)
// The owner's Visual requests waiting on a card, item.visual_requests, oldest first: each by its event's id, with the
// words, files or question sent with it. The orchestrator answers with an image or a page (visual-answers.mjs), or
// briefs a reader to draw the page, whose page answers it. readers holds when each such brief was written.
import { READER } from './agent-kinds.mjs';
import { orCovered } from './planner-requests.mjs';

/** @typedef {import('./stored.d.ts').VisualRequest} VisualRequest */

/** @param {any} item @param {VisualRequest} request */
export const requestVisual = (item, request) => { item.visual_requests = [...(item.visual_requests ?? []), request]; };

// The requests a brief of kind, written at `at`, takes from item. A reader whose report is a page takes them all, and
// they stay until its page is placed. A prototype takes them for good, being about how the product should look, unless
// the owner asked for it themself (tapped). → what the owner sent with each, as a briefs entry's asks, none for a bare tap
export function takeRequests(item, { kind, report, at, tapped }) {
  const requests = item.visual_requests ?? [];
  if (kind === READER && report === 'page') for (const request of requests) request.readers = [...(request.readers ?? []), at];
  else if (kind === 'prototype' && !tapped) delete item.visual_requests;
  else return [];
  return requests.filter((r) => r.text || r.note || r.files?.length)
    .map(({ text = undefined, note = undefined, files = undefined }) => ({ ...(text || note ? { text: text || note } : {}), ...(files?.length ? { files } : {}) }));
}

// The wait of built card it's oldest request no reader has, or null. A reader has it from its brief until its run ends,
// a paused one's too, which resumes (planner-resume.mjs).
export function visualWait(it) {
  const has = (at) => it.briefs.some((b) => b.brief?.at === at) || it.agents.some((a) => a.page === at && (!a.done || a.pause));
  const open = it.lane === 'done' ? [] : it.visualRequests.filter((r) => !r.readers?.some(has));
  if (!open.length) return null;
  const words = open.map((r) => r.text || r.note).filter(Boolean).map((w) => `"${w}"`).join(' and ');
  return { kind: 'visual', since: open[0].at, next: `Show the owner what they asked to see${words ? `, ${words}` : ', what the thread last discussed'}: an image (thread ${it.key} --text --image), a page (visual add ${it.key} --file --title), or a reader that draws a page too long to draw yourself (item_brief ${it.key} --kind reader --format page). Words alone leave it waiting. When it is about how the product should look, say so in the thread and brief a prototype, which takes it over${orCovered(it.key)}` };
}
