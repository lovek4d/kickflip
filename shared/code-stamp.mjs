// A stamp of a module's code: the content hash of the file and of every relative module it imports, read from its
// import graph (static `import … from` and `export … from`). A long-running process takes one as it starts and asks
// changed() each time it wakes, to learn that the code it runs is no longer the code on disk.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const SPECIFIER = /(?:^|\n)\s*(?:import|export)\s[^'"`;]*?\bfrom\s*['"](\.[^'"]+)['"]|(?:^|\n)\s*import\s*['"](\.[^'"]+)['"]/g;

function graphOf(entry) {
  const files = new Set();
  const visit = (file) => {
    if (files.has(file)) return;
    files.add(file);
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { return; }
    for (const m of text.matchAll(SPECIFIER)) visit(path.resolve(path.dirname(file), m[1] ?? m[2]));
  };
  visit(path.resolve(entry));
  return [...files].sort();
}

const hashOf = (files) => {
  const hash = crypto.createHash('sha1');
  for (const file of files) {
    hash.update(file);
    try { hash.update(fs.readFileSync(file)); } catch { hash.update('missing'); }
  }
  return hash.digest('hex');
};

// → { files, changed() }: the files of entry's import graph as they are now, and whether their content differs from it.
export function codeStamp(entry) {
  const files = graphOf(entry);
  const stamp = hashOf(files);
  return { files, changed: () => hashOf(files) !== stamp };
}
