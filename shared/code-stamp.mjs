// A stamp of a module's code: the content hash of the file and of every relative module it imports, read from its
// import graph (static `import … from` and `export … from`). The hub takes one of its own code and of each board
// server's, and a watcher takes one of its own, to learn that the code a process runs is no longer the code on disk.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileMark } from './file-mark.mjs';

const SPECIFIER = /(?:^|\n)\s*(?:import|export)\s[^'"`;]*?\bfrom\s*['"](\.[^'"]+)['"]|(?:^|\n)\s*import\s*['"](\.[^'"]+)['"]/g;

// entry's import graph as read now. marks: each file's and each missing import's, taken before its read.
function readGraph(entry) {
  const root = path.dirname(path.dirname(entry));
  const marks = new Map();
  const texts = new Map();
  const visit = (file) => {
    if (marks.has(file)) return;
    marks.set(file, fileMark(file));
    let text;
    try { text = fs.readFileSync(file); } catch (e) {
      // A read that failed on a file that is there is tried again: no mark reads as this one.
      if (e.code !== 'ENOENT') marks.set(file, 'unread');
      return;
    }
    texts.set(path.relative(root, file), text);
    for (const m of text.toString('utf8').matchAll(SPECIFIER)) visit(path.resolve(path.dirname(file), m[1] ?? m[2]));
  };
  visit(entry);
  const files = [...texts.keys()].sort();
  const hash = crypto.createHash('sha256');
  for (const file of files) hash.update(file).update('\0').update(texts.get(file)).update('\0');
  return { marks, files, hash: hash.digest('hex').slice(0, 12) };
}

// entry → what its last read found
const kept = new Map();

// → {hash, files: [path from the folder over entry's]}: the code of entry's import graph as it is on disk. The files
// are read and hashed again only once one of them moved (./file-mark.mjs).
export function codeOf(entry) {
  const at = path.resolve(entry);
  let last = kept.get(at);
  if (!last || [...last.marks].some(([file, mark]) => fileMark(file) !== mark)) kept.set(at, last = readGraph(at));
  return { hash: last.hash, files: last.files };
}
