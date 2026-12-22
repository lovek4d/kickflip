// The page's request table (public/ui-requests.js), run here as the page runs it, so the board names each request by the
// one table (the event a tap sends, the brief kind an ask carries) and shows a skill's words as the page does.
// docs/adr/2026-12-02-2200-the-page-reads-its-requests-from-one-table.md
import fs from 'node:fs';
import vm from 'node:vm';

const page = vm.createContext({});
vm.runInContext(fs.readFileSync(new URL('./public/ui-requests.js', import.meta.url), 'utf8'), page);
export const { REQUESTS, requestBy, typedText } = page.BoardUI;

// docs/adr/2026-12-22-1135-only-grill-prototype-and-visual-are-the-owners-buttons.md: reviewer and research are briefs
// only agents ask for. These are the events their buttons sent, by brief, which threads from before still hold.
export const PAST_REQUESTS = { 'review-request': 'reviewer', 'research-request': 'research' };
const BUTTON_BRIEFS = REQUESTS.map((r) => r.brief);
// The brief kinds an ask's request names: each button's, and the agents' own.
export const ASK_REQUESTS = [...BUTTON_BRIEFS, ...Object.values(PAST_REQUESTS)];
// What the hub's route takes as a request: a handoff is a session's ask, any other the owner's from the page.
export const routeBriefs = (handoff) => (handoff === undefined ? BUTTON_BRIEFS : ASK_REQUESTS);
// Why a send of kind with body is refused, or null: either button's event, as a page drawn before may still send, and the
// owner's ask for either brief. An agent's ask, posted with no sign-in, may name them.
export const refusedRequest = (kind, body, owner) => (Object.hasOwn(PAST_REQUESTS, kind) || (owner && kind === 'ask' && Object.values(PAST_REQUESTS).includes(body.request))
  ? 'Review and Research aren’t buttons any more, so nothing ran. Ask for one in a message.' : null);
