// A JSON state file that exists but doesn't parse: its bytes are copied to <file>.bad-<timestamp> beside it and a line
// goes to stderr (hub.log for the hub, a board server's log for a board) before the reader falls back, so the next save
// that writes over it loses nothing. The same bytes are kept once: a sibling .bad- copy with them stops a second copy.
import fs from 'node:fs';
import path from 'node:path';

export function keepBadBytes(file, text) {
  if (text.trim() === '') return;
  const dir = path.dirname(file);
  const prefix = `${path.basename(file)}.bad-`;
  try {
    for (const name of fs.readdirSync(dir)) {
      if (name.startsWith(prefix) && fs.readFileSync(path.join(dir, name), 'utf8') === text) return;
    }
    const copy = `${file}.bad-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    fs.writeFileSync(copy, text);
    console.error(`${new Date().toISOString()} ${file} does not parse; its bytes are kept in ${copy}`);
  } catch (e) {
    console.error(`${new Date().toISOString()} ${file} does not parse and its bytes could not be kept: ${e.message}`);
  }
}
