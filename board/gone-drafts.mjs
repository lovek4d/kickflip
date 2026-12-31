// docs/adr/2026-11-18-1200-composer-drafts-live-on-the-server.md: a board's draft goes with what it belongs to
// (shared/drafts.mjs draftKeeper), its schedules and rules being read beside the board.
import { draftKeeper, pruneDrafts } from '../shared/drafts.mjs';
import { readSchedules } from './schedules.mjs';
import { readBoardRules } from './settings.mjs';

// Drops each draft of the board at site whose task, question, prototype page, schedule or rule is gone from board.
export const pruneGoneDrafts = async (site, board) => pruneDrafts(site, draftKeeper(board, await readSchedules(site), await readBoardRules(site)));
