// [The board stores who let a task start](../docs/adr/2026-12-25-0306-the-board-stores-who-let-a-task-start.md)
// The go-ahead of every task on a board from before it was stored (migrations.mjs MIGRATIONS).
import fs from 'node:fs/promises';
import path from 'node:path';
import { implementAsk } from './ask-start.mjs';
import { inIntake } from './asks.mjs';
import { STAGED_PHASES } from './briefs-due.mjs';
import { archiveFile, archiveWrite, leftTodo } from './cards.mjs';
import { editJSON, itemSources, readEvents } from './files.mjs';
import { cancelStart, letStart } from './go-ahead.mjs';
import { startedBy } from './implement-on-record.mjs';

const readPlain = async (file) => JSON.parse(await fs.readFile(file, 'utf8').catch((e) => { if (e.code === 'ENOENT') return '{}'; throw e; }));

// Each task staged, ready or past Todo, the archive's included, gets one whose cause is earlier, so nothing ready, building
// or landing stops for the check. A New ask that came with its Start gets that Start. A task whose Start the owner
// cancelled, with none since, stores the Cancel. → a line per file changed
/** @param {string} site */
export async function storeStarts(site) {
  const events = await readEvents(site);
  const asks = new Map(events.filter((e) => e.kind === 'ask').map((e) => [e.id, e]));
  const cancels = new Map(events.filter((e) => e.kind === 'card-cancel').map((e) => [e.data?.key, String(e.ts)]));
  // Changes one task of file slug, its key when the archive's. → whether it did
  const store = (key, item) => {
    if (item.go_ahead || item.start_cancelled) return false;
    if (leftTodo(item) || STAGED_PHASES.includes(item.phase)) letStart(item, 'earlier', item.staged_at ?? item.ready_at ?? item.lane_at ?? item.created);
    else if (item.from_ask && inIntake(item) && implementAsk(events, item.from_ask)) letStart(item, startedBy(asks.get(item.from_ask)), asks.get(item.from_ask).ts);
    else if (cancels.has(key)) cancelStart(item, cancels.get(key));
    else return false;
    return true;
  };
  const lines = [];
  // cardsOf: a file's tasks as [{key, item}].
  const storeFile = async (file, cardsOf) => {
    const due = cardsOf(structuredClone(await readPlain(file))).some(({ key, item }) => store(key, item));
    if (!due) return;
    const count = await editJSON(file, (value) => cardsOf(value).filter(({ key, item }) => store(key, item)).length, { told: false });
    lines.push(`${path.basename(file)}: stored who let ${count} task${count === 1 ? '' : 's'} start`);
  };
  for (const { slug, file } of await itemSources(site)) await storeFile(file, (itemFile) => (itemFile.items ?? []).map((item) => ({ key: `${slug}/${item.id}`, item })));
  await archiveWrite(site, () => storeFile(archiveFile(site), (archive) => archive.cards ?? []));
  return lines;
}
