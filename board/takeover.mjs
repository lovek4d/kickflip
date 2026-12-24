// [A build with no session to resume gets a new one in its place](../docs/adr/2026-12-24-0758-a-build-with-no-session-to-resume-gets-a-new-one-in-its-place.md)
// The new build builder resume starts where the card's build has no session of its own to resume (build-resume.mjs
// resumable): a Codex one, or a Claude one whose session was never recorded.
import { newsLines } from './builder-news.mjs';
import { appendStatus, threadEntries } from './cards.mjs';
import { editRecord } from './edit-item.mjs';
import { unreadNews } from './run-notes.mjs';
import { builderFile, readRecord, startBuilder } from './runs.mjs';
import { boardWorktree } from './worktree.mjs';

// Opens a new build of the kind the pick names now on a card In Progress, in the worktree its last build kept, for the
// board server to launch. → {key, kind, model, worktree}
export async function startInPlace(site, key) {
  const { kind, model, worktree } = await startBuilder(site, key, { kind: 'build', dispatch: 'hub', ownWorktree: (opts) => boardWorktree(site, key.split('/')[1], opts) });
  return { key, kind, model, worktree };
}

// Opens the new build over the one {file, record} marked rerun (startInPlace), its record saying which run it takes over.
// An old one whose process went with its record open closes first, so it is kept as a past run and its kind isn't taken
// up. A start that is refused or held leaves the mark for the next pass. → startInPlace's, or null when the mark is gone
/** @param {string} site @param {string} key @param {{file: string, record: import('./stored.d.ts').RunRecord}} build */
export async function takeOver(site, key, { file, record }) {
  const rerun = await editRecord(file, (current) => {
    if (!current.rerun || current.started !== record.started) return null;
    current.done ??= new Date().toISOString();
    return current.rerun;
  });
  if (!rerun) return null;
  const started = await startInPlace(site, key);
  await editRecord(file, (current) => { current.takes_over = { run: record.started, ...(rerun.pr ? { pr: rerun.pr } : {}) }; });
  await appendStatus(site, key, 'builder-told', { text: rerun.text, summary: rerun.summary });
  return started;
}

// What the brief of the card's build says of the one it takes over, until its own builder start: the words waiting for
// it, and the thread since that one started. → {pr?, news, lines}, or null when it takes over none
export async function takeoverFacts(site, key) {
  const record = await readRecord(await builderFile(site, key));
  if (!record?.takes_over) return null;
  const { run, pr } = record.takes_over;
  const since = (await threadEntries(site, key)).filter((m) => String(m.ts) >= run);
  return { pr, news: newsLines(key, await unreadNews(site, record), record.kind), lines: since.map((m) => `${m.ts} ${m.who}: ${m.whole ?? m.text}`) };
}
