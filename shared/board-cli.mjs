// docs/adr/2026-12-05-0040-the-board-cli-is-one-allowed-command.md: every agent calls the board CLI one way,
// `kickflip board --site <route> <command>`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cloneRoot } from './repos.mjs';

export const boardCli = (route) => `kickflip board --site ${route}`;

// A folder holding `kickflip`, a link to this install's bin/kickflip.mjs, which every session and builder the hub or a
// board launches gets first on its PATH: a clone install puts no kickflip on the PATH. The link is made again whenever
// it names another install. → the folder
export function kickflipBinDir(home = os.homedir(), root = cloneRoot()) {
  const dir = path.join(home, '.claude', 'kickflip', 'bin');
  const link = path.join(dir, 'kickflip');
  const target = path.join(root, 'bin', 'kickflip.mjs');
  fs.mkdirSync(dir, { recursive: true });
  let current = null;
  try { current = fs.readlinkSync(link); } catch {}
  if (current !== target) {
    const temp = `${link}.${process.pid}`;
    fs.rmSync(temp, { force: true });
    fs.symlinkSync(target, temp);
    fs.renameSync(temp, link);
  }
  return dir;
}
export const withKickflip = (PATH) => `${kickflipBinDir()}:${PATH || ''}`;
