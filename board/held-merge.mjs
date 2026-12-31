// docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md
// The land a held card's Merge tap starts, from the board server: `board.mjs merge <key>`, detached so a land that
// restarts the server finishes, writing its outcome to the card's thread itself (finish.mjs landHeld).
// KICKFLIP_MERGE_CMD='["<cmd>", …]' replaces node and board.mjs.
import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import path from 'node:path';
import { nodeBin } from '../bin/install.mjs';
import { logName, logsDir, MERGE_WORD } from '../shared/run-log.mjs';
import { appendStatus } from './cards.mjs';
import { BOARD_CLI } from './headless.mjs';

// Starts it for card key of the board at site, served at route, its log in home's logs folder, named for at.
/** @param {string} site @param {string} key @param {{route: string, home: string, at: Date}} from */
export function runHeldMerge(site, key, { route, home, at }) {
  const logs = logsDir(home);
  mkdirSync(logs, { recursive: true });
  const out = openSync(path.join(logs, logName(MERGE_WORD, key.split('/')[1], at)), 'a');
  const cmd = process.env.KICKFLIP_MERGE_CMD ? JSON.parse(process.env.KICKFLIP_MERGE_CMD) : [nodeBin(), BOARD_CLI];
  const child = spawn(cmd[0], [...cmd.slice(1), '--site', route, 'merge', key], { detached: true, stdio: ['ignore', out, out] });
  closeSync(out);
  child.on('error', (e) => appendStatus(site, key, 'land-failed', { why: `the merge couldn't run (${e.message})` }).catch(() => {}));
  child.unref();
}
