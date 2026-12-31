// The migrations that rewrite a stored field into its present shape, in the item files, the Done archive, the threads and
// data/fixes.json (migrations.mjs MIGRATIONS). Each leaves what is in that shape already, so a second run changes nothing.
import fs from 'node:fs/promises';
import path from 'node:path';
import { archiveFile, archiveWrite } from './cards.mjs';
import { withFix } from './ci-fix.mjs';
import { editJSON, itemSources, replace } from './files.mjs';
import { PROTOTYPE_LINE } from './prototype-rounds.mjs';

// null for no such file; any other failed read throws, so the migration runs again at the next start.
const readPlain = async (file) => JSON.parse(await fs.readFile(file, 'utf8').catch((e) => { if (e.code === 'ENOENT') return 'null'; throw e; }));
// Runs edit on file's JSON once a dry run says it changes something. → its line, or none
async function edited(file, edit, what) {
  const value = await readPlain(file);
  if (!value || !edit(value)) return [];
  await editJSON(file, edit, { told: false });
  return [`${path.basename(file)}: stored ${what}`];
}
const counted = (list, change) => list.filter(change).length > 0;

// Runs change on each line of file, a thread, that holds the bytes in holds, and rewrites the lines it changed in place.
// A line appended while one is made makes it start over. → its line, or none
async function editLines(file, holds, change, what) {
  for (;;) {
    const text = await fs.readFile(file, 'utf8');
    if (!text.includes(holds)) return [];
    const lines = text.split('\n').map((l) => {
      if (!l.includes(holds)) return l;
      const m = JSON.parse(l);
      return change(m) ? JSON.stringify(m) : l;
    });
    const next = lines.join('\n');
    if (next === text) return [];
    if ((await fs.stat(file)).size !== Buffer.byteLength(text)) continue;
    await replace(file, next, { told: false });
    return [`${path.basename(file)}: ${what}`];
  }
}
// editLines over every thread of the board. → a line per file changed
async function editThreads(site, holds, change, what) {
  const threads = path.join(site, 'data', 'threads');
  const names = (await fs.readdir(threads).catch(() => [])).filter((n) => n.endsWith('.jsonl'));
  return (await Promise.all(names.map((n) => editLines(path.join(threads, n), holds, change, what)))).flat();
}

// [A prototype's versions work as a visual's do](../docs/adr/2026-12-31-0750-a-prototypes-versions-work-as-a-visuals-do.md)
// A shown prototype's line that names the version before it by its topic, follows, names it by its page, replaces, as a
// visual's does. → a line per file changed
const followsToReplaces = (m) => {
  if (m.kind !== PROTOTYPE_LINE || !m.follows) return false;
  m.replaces = `prototype-${m.follows}.html`;
  delete m.follows;
  return true;
};
export const storeReplaces = (site) => editThreads(site, '"follows"', followsToReplaces, 'stored the page each prototype replaces');

// [A run on any other PR of a task works in a worktree of its own](../docs/adr/2026-12-30-2352-a-run-on-any-other-pr-of-a-task-works-in-a-worktree-of-its-own.md)
// What a task keeps of its fix runs, of its last one alone, goes by the PR head that one ran on: ci_ran {head, base} and
// ci_excused {head, checks} on its item, and its fix, '<head>:<checks>', in data/fixes.json. → a line per file changed
export async function fixesByHead(site) {
  const what = 'each fix run by its head';
  const byHead = (item, field, value) => {
    const had = item[field];
    if (!had || !(value in had)) return false;
    item[field] = had.head && had[value] ? { [had.head]: had[value] } : {};
    return true;
  };
  const move = (item) => [byHead(item, 'ci_ran', 'base'), byHead(item, 'ci_excused', 'checks')].some(Boolean);
  const lines = [];
  for (const { file } of await itemSources(site)) lines.push(...await edited(file, (itemFile) => counted(itemFile.items ?? [], move), what));
  lines.push(...await archiveWrite(site, () => edited(archiveFile(site), (archive) => counted(archive.cards ?? [], (c) => move(c.item)), what)));
  lines.push(...await edited(path.join(site, 'data', 'fixes.json'), (fixes) => counted(Object.entries(fixes), ([key, fix]) => {
    if (typeof fix !== 'string') return false;
    fixes[key] = withFix({}, fix);
    return true;
  }), what));
  return lines;
}
