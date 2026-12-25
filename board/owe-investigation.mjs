// docs/adr/2026-12-25-0250-a-filed-task-is-investigated-before-its-start-is-offered.md: a task the orchestrator files
// owes the investigation a task the owner writes does.
import { loadToChange, readThreadLog, threadFile } from './cards.mjs';
import { readItem } from './done-archive.mjs';
import { editItem } from './edit-item.mjs';
import { investigationOwed } from './reader-waits.mjs';

// Opens task key's investigation, once item add has filed it, with the flags it was given. None where there is nothing
// to investigate yet: a task filed past discussing or blocked, one the board's event reported (a release), and a split
// of a task that owes none itself. Its first line is already written, so it doesn't end the wait.
export async function oweInvestigation(site, key, { phase, deps, blockedUntil, fromEvent, split }) {
  if (phase !== 'discussing' || deps !== undefined || blockedUntil !== undefined || fromEvent !== undefined) return;
  if (split) {
    const { item: { parent } } = await loadToChange(site, key);
    if (!investigationOwed((await readItem(site, parent)).item, await readThreadLog(threadFile(site, parent)))) return;
  }
  await editItem(site, key, (item) => { item.triaged = { at: new Date().toISOString(), phase: item.phase }; });
}
