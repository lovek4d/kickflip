// The folders the package ships, as package.json's files names them (bin, board, hub, ...): the one list the tests
// read that copy kickflip's code into a scratch clone or install, so a new top-level folder reaches them all.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PACKAGE_DIRS = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).files
  .filter((f) => /^[\w-]+\/$/.test(f)).map((f) => f.slice(0, -1));
