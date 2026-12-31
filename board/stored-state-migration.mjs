// The migrations that fill each field a sentence stood in for, and the only code that still reads those sentences
// ([A task's state is stored where its sentence is written](../docs/adr/2026-12-20-1636-a-tasks-state-is-stored-where-its-sentence-is-written.md)).
// Each fills a field only where it is missing, so a second run changes nothing.
import fs from 'node:fs/promises';
import path from 'node:path';
import { archiveFile, archiveWrite, cardName, ownerFile } from './cards.mjs';
import { withFix } from './ci-fix.mjs';
import { cardTitleFault, titleType } from './commit-message.mjs';
import { RESOLVED_AS } from './domain.mjs';
import { editJSON, itemSources, replace } from './files.mjs';
import { HUB } from './hub-lines.mjs';
import { CALL } from './land-records.mjs';
import { PROTOTYPE_LINE } from './prototype-rounds.mjs';

// null for no such file; any other failed read throws, so the migration runs again at the next start.
const readPlain = async (file) => JSON.parse(await fs.readFile(file, 'utf8').catch((e) => { if (e.code === 'ENOENT') return 'null'; throw e; }));
// Sets field on record to value where it has none. → whether it did
const fill = (record, field, value) => {
  if (value === undefined || record[field] !== undefined) return false;
  record[field] = value;
  return true;
};
// Runs edit on file's JSON once a dry run says it changes something. → its line, or none
async function edited(file, edit, what) {
  const value = await readPlain(file);
  if (!value || !edit(value)) return [];
  await editJSON(file, edit, { told: false });
  return [`${path.basename(file)}: stored ${what}`];
}
const counted = (list, change) => list.filter(change).length > 0;

// An onboarding task's title as onboarding.mjs writes it, or wrote it before kickflip kept its own copy of the scripts.
const SCRIPT_TITLE = /^chore\(kickflip\): (?:(test|build|release) script for |add the repo's \.kickflip\/(test|build|release) script$)/;
const DOCS_TITLES = ['chore(repo): write the CONTEXT.md glossary and the first ADR', 'chore(repo): write the CONTEXT.md glossary', 'chore(repo): write the first ADR'];
const onboardingOf = (title) => {
  const script = SCRIPT_TITLE.exec(title);
  if (script) return script[1] ?? script[2];
  return title.startsWith('chore(kickflip): pick the build target for ') ? 'target' : DOCS_TITLES.includes(title) ? 'docs' : undefined;
};
const fillItem = (item) => {
  const typed = fill(item, 'type', cardTitleFault(item.title) ? undefined : titleType(item.title));
  return fill(item, 'onboarding', onboardingOf(item.title)) || typed;
};

const RESOLVED_WORDS = { Answered: RESOLVED_AS.sent, 'Skipped: you tapped Implement': RESOLVED_AS.implement };
// filed: {<audit task's key> <filed task's name>: <its key>}
const fillQuestion = (q, filed) => {
  const as = fill(q, 'resolved_as', RESOLVED_WORDS[q.resolved]);
  const ref = /^Filed as (.+)\.$/.exec(q.resolved ?? '')?.[1];
  return fill(q, 'filed', filed.get(`${q.topic?.slice('item:'.length)} ${ref}`)) || as;
};

const NOT_CAUSED = 'Not caused by this change: ';
const fillCall = (call, failing) => {
  if (call.text.startsWith('Question:')) return fill(call, 'kind', CALL.question);
  if (!call.text.startsWith(NOT_CAUSED)) return false;
  const named = call.text.slice(NOT_CAUSED.length);
  const checks = failing.filter((c) => named === c || named.startsWith(`${c},`));
  return checks.length > 0 && fill(call, 'kind', CALL.notCaused) && fill(call, 'checks', checks);
};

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
// The line a triage's fold writes.
const markFold = (m) => m.who === 'claude' && !m.kind && !m.command && m.text?.startsWith('Triaged:') && fill(m, 'triaged', true);

// [An agent names the owner's message by its event id](../docs/adr/2026-12-20-2140-an-agent-names-the-owners-message-by-its-event-id.md)
// Each rereview-asked line gets the ask it says: its PR from its ref, its approver and its head's short sha from its
// words, which held nothing more. → a line per file changed
const REREVIEW = /^Asked (\S+) to look again at PR \{ref1\} at ([0-9a-f]+)$/;
const fillRereview = (m) => {
  const [ref] = m.refs ?? [];
  const said = m.kind === HUB && m.line === 'rereview-asked' && ref?.type === 'pr' && REREVIEW.exec(m.text);
  return Boolean(said) && fill(m, 'rereview', { repo: ref.project, pr: ref.id, who: said[1], head: said[2] });
};
export const storeRereviews = (site) => editThreads(site, '"rereview-asked"', fillRereview, 'stored each ask to look again');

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

const markOnboarding = (item) => Boolean(item.onboarding) && fill(item, 'no_ticket', true);

// Marks every onboarding task, a Done or archived one too, since a reopen would otherwise reach a ticket it holds.
// [One stored mark keeps a task off the tracker](../docs/adr/2026-12-25-1340-one-stored-mark-keeps-a-task-off-the-tracker.md)
// → a line per file changed
export async function storeNoTicket(site) {
  const lines = [];
  const what = 'which tasks get no ticket';
  for (const { file } of await itemSources(site)) {
    lines.push(...await edited(file, (itemFile) => counted(itemFile.items ?? [], markOnboarding), what));
  }
  lines.push(...await archiveWrite(site, () => edited(archiveFile(site), (archive) => counted(archive.cards ?? [], (c) => markOnboarding(c.item)), what)));
  return lines;
}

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

// → a line per file changed
export async function storeState(site) {
  const lines = [];
  const filed = new Map();
  for (const { slug, dir, file } of await itemSources(site)) {
    const items = (await readPlain(file))?.items ?? [];
    for (const it of items) if (it.parent) filed.set(`${it.parent} ${await cardName(site, `${slug}/${it.id}`)}`, `${slug}/${it.id}`);
    lines.push(...await edited(file, (itemFile) => counted(itemFile.items ?? [], fillItem), 'what each title said'));
    const failing = new Map(items.map((it) => [it.id, it.fix_run?.failing ?? []]));
    const agents = path.join(dir, 'agents');
    const records = (await fs.readdir(agents).catch(() => [])).filter((n) => n.endsWith('.json'));
    const fillCalls = (n) => (record) => counted(record.calls ?? [], (c) => fillCall(c, failing.get(n.slice(0, -5).split('@')[0]) ?? []));
    lines.push(...(await Promise.all(records.map((n) => edited(path.join(agents, n), fillCalls(n), 'what each call said')))).flat());
  }
  const fillQuestions = (questions) => counted(questions ?? [], (q) => fillQuestion(q, filed));
  lines.push(...await edited(ownerFile(site), (owner) => fillQuestions(owner.items), 'how each question was resolved'));
  lines.push(...await archiveWrite(site, () => edited(archiveFile(site), (archive) => counted(archive.cards ?? [], (c) => {
    const item = fillItem(c.item);
    return fillQuestions(c.questions) || item;
  }), "what each archived task's title and questions said")));
  return [...lines, ...await editThreads(site, '"Triaged:', markFold, "marked the triage's lines")];
}
