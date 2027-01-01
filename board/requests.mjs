// The page's tables of taps and requests (public/ui-requests.js) and of a thread's command lines (public/ui-icon-text.js),
// run here as the page runs them, so the board names each tap and request by the one table (its event, its line, the
// brief kind an ask carries), and shows a skill's words and when something was written as the page does.
// docs/adr/2026-12-02-2200-the-page-reads-its-requests-from-one-table.md
import fs from 'node:fs';
import vm from 'node:vm';

const page = vm.createContext({});
for (const file of [new URL('./public/ui-icon-text.js', import.meta.url), new URL('./public/ui-requests.js', import.meta.url)]) vm.runInContext(fs.readFileSync(file, 'utf8'), page);
export const { LINES, REQUESTS, TAPS, describeTap, requestBy, typedText, whenWritten } = page.BoardUI;

// The request events that send a question to a prototype or the grill (domain.mjs ownerQuestion's requestEvents).
export const sendsAway = (e) => e.kind === 'prototype-request' || e.kind === 'grill-more';

// The page's send that event e of a card came from, for its thread line: sendId, the send e records, or saidWith, the tap
// whose message e is, recorded ahead of the tap itself (tap-say.mjs say).
export const sendOf = ({ data }) => ({ ...(data.sendId ? { sendId: data.sendId } : {}), ...(data.saidWith ? { saidWith: data.saidWith } : {}) });

// docs/adr/2026-12-22-1135-only-grill-prototype-and-visual-are-the-owners-buttons.md: these are the events two past
// buttons sent, by brief, which threads from before still hold.
export const PAST_REQUESTS = { 'review-request': 'reviewer', 'research-request': 'research' };
// The brief kinds an ask's request names: each button's, and a reader's, which only agents ask for.
export const ASK_REQUESTS = [...REQUESTS.map((r) => r.brief), 'reader'];
const NO_BUTTON = ['reader', ...Object.values(PAST_REQUESTS)];
// Why a send of kind with body is refused, or null: a past button's event, as a page drawn before may still send, and
// the owner's ask for a brief no button sends. An agent's ask, posted with no sign-in, may name a reader's. card-build is
// the past Build button's ([Only the pull starts a ready task](../docs/adr/2026-12-26-0430-only-the-pull-starts-a-ready-task.md)).
export const refusedRequest = (kind, body, owner) => {
  if (kind === 'card-build') return 'This page is out of date, so nothing started. Reload it, then tap Start.';
  return Object.hasOwn(PAST_REQUESTS, kind) || (owner && kind === 'ask' && NO_BUTTON.includes(body.request))
    ? 'Review and Research aren’t buttons any more, so nothing ran. Ask for one in a message.' : null;
};
