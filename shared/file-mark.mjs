// What tells a file moved without reading it: its modification and change times to the nanosecond, its size and its
// inode, or 'missing'. A reader that keeps what it read takes the mark before the read, so a write during it shows on
// the next look (docs/adr/2026-12-26-0945-noticing-new-code-or-lines-reads-only-what-moved.md).
import fs from 'node:fs';

export function fileMark(file) {
  try {
    const s = fs.statSync(file, { bigint: true });
    return `${s.mtimeNs} ${s.ctimeNs} ${s.size} ${s.ino}`;
  } catch { return 'missing'; }
}
