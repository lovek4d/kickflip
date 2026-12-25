// A migration's change to every task on a board, the archive's included (migrations.mjs MIGRATIONS).
import fs from 'node:fs/promises';
import path from 'node:path';
import { archiveFile, archiveWrite } from './cards.mjs';
import { editJSON, itemSources } from './files.mjs';

const readPlain = async (file) => JSON.parse(await fs.readFile(file, 'utf8').catch((e) => { if (e.code === 'ENOENT') return '{}'; throw e; }));

// Runs change(key, item) on each task, which changes it and answers whether it did; a file with none to change is left
// alone. An archived task stays in the archive. said(count) is what became of count tasks. → a line per file changed
/** @param {string} site @param {(key: string, item: any) => boolean} change @param {(tasks: string) => string} said */
export async function changeEveryTask(site, change, said) {
  const lines = [];
  // cardsOf: a file's tasks as [{key, item}].
  const changeFile = async (file, cardsOf) => {
    if (!cardsOf(await readPlain(file)).some(({ key, item }) => change(key, item))) return;
    const count = await editJSON(file, (value) => cardsOf(value).filter(({ key, item }) => change(key, item)).length, { told: false });
    lines.push(`${path.basename(file)}: ${said(`${count} task${count === 1 ? '' : 's'}`)}`);
  };
  for (const { slug, file } of await itemSources(site)) await changeFile(file, (itemFile) => (itemFile.items ?? []).map((item) => ({ key: `${slug}/${item.id}`, item })));
  await archiveWrite(site, () => changeFile(archiveFile(site), (archive) => archive.cards ?? []));
  return lines;
}
