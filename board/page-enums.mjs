// The page scripts the board shares its enums and its lanes' order with (public/ui-enums.js, public/ui-order.js). They
// have no exports, and the page loads them as they are, so node runs them the same way.
import fs from 'node:fs';
import vm from 'node:vm';

const enums = vm.createContext({});
for (const file of ['ui-enums.js', 'ui-order.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), enums);
export const { JOIN_STATES, ASKING, BUTTON, ACTION_KIND, BUILDER_KIND, PR_STATE, PHASES, briefsBuilder, resolvedByOf, needsAction, RANK, rankOf, softBumpsOf, laneOrder, isMessage, messageParts, countsUnread, isSent, KEPT, SYNCED, keeps } = enums.BoardUI;
