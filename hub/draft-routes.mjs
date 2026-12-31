// [Every form keeps what you typed](../docs/adr/2026-12-26-1900-every-form-keeps-what-you-typed.md)
// The drafts of the hub's own forms, New board, New course, a reviewer's and a hub rule's, in
// ~/.claude/kickflip/data/drafts.json (shared/drafts.mjs). hub.mjs serves them:
//   /_hub/api/drafts  GET {drafts: {id: draft}}; POST {id: form:…, fields, times} saves the newest change to each field by
//                     its device's clock → the draft as kept, or 400 {error}
import os from 'node:os';
import path from 'node:path';
import { RULE_FORM, answerDrafts, pruneDrafts } from '../shared/drafts.mjs';

export const hubDraftsDir = () => path.join(os.homedir(), '.claude', 'kickflip');
// What a page may send: the draft's cap of characters at three bytes each, with room for its times.
const BODY_LIMIT = 80 * 1024;

// A reviewer's draft goes with them.
export const dropReviewerDraft = (id) => pruneDrafts(hubDraftsDir(), (draft) => draft !== `form:reviewer:${id}`);
// A hub rule's draft goes with it: each of a rule not among rules.
export const dropRuleDrafts = (rules) => pruneDrafts(hubDraftsDir(), (draft) => !draft.startsWith(RULE_FORM) || rules.some((r) => RULE_FORM + r.id === draft));

// readJSONBody is the hub's. → handle(req, res, p, sendJSON): answers the route above and returns true, else false.
export function draftRoutes({ readJSONBody }) {
  return async (req, res, p, sendJSON) => {
    if (p !== '/_hub/api/drafts' || !['GET', 'POST'].includes(req.method)) return false;
    sendJSON(...await answerDrafts(hubDraftsDir(), req.method === 'POST' ? () => readJSONBody(req, BODY_LIMIT) : null, { formsOnly: true }));
    return true;
  };
}
