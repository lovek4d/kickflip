#!/usr/bin/env node
// git's merge driver for the shared/*-ceilings.json files (.gitattributes `merge=ceilings`), run from the worktree's top as
// `node scripts/merge-ceilings.mjs %O %A %B` (../shared/merge-drivers.mjs registers it). It writes into %A each file's
// lower ceiling of the two sides, and drops a file either side dropped from the base %O; a file only one side added
// keeps that side's value. A side only lowers or deletes ceilings, so two of them merge without a conflict.
import fs from 'node:fs';

const [basePath, oursPath, theirsPath] = process.argv.slice(2);
// An add/add merge has no base: git passes an empty file.
const read = (file) => {
  const text = fs.readFileSync(file, 'utf8');
  return text.trim() ? JSON.parse(text) : {};
};
const [base, ours, theirs] = [basePath, oursPath, theirsPath].map(read);

const merged = [...new Set([...Object.keys(ours), ...Object.keys(theirs)])]
  .filter((file) => !(file in base) || (file in ours && file in theirs))
  .sort()
  .map((file) => [file, Math.min(ours[file] ?? Infinity, theirs[file] ?? Infinity)]);
fs.writeFileSync(oursPath, JSON.stringify(Object.fromEntries(merged), null, 2) + '\n');
