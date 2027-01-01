// The lead sections of a task's notes, as text: its title, Original task, Orchestrator triage, then Working notes
// ([A task's notes lead with Original task, Orchestrator triage and Working notes](../docs/adr/2026-12-01-1706-a-tasks-notes-lead-with-original-task-triage-and-working-notes.md)).
// create-item.mjs writes them as the task is made and questions.mjs every write after.

// Whether notes are led: Working notes is the last lead section, and every later write appends to the end of it as a ###
// sub-section, or to the end of Orchestrator triage as a stamped paragraph.
export const LED = /^## Working notes$/m;
export const trimmed = (body) => body.replace(/^\n+|\s+$/g, '');
// body with its markdown headings, outside code fences, by levels deeper (at most ######), so they sit inside the
// section they are written to.
export function nested(body, by) {
  let fenced = false;
  return body.split('\n').map((line) => {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const hashes = !fenced && /^(#{1,6}) /.exec(line)?.[1].length;
    return hashes ? `${'#'.repeat(Math.min(6, hashes + by))}${line.slice(hashes)}` : line;
  }).join('\n');
}
const pad2 = (n) => String(n).padStart(2, '0');
// The owner's local date and time as a notes line or heading keeps it, which the notes sheet draws the date from
// (public/ui-markdown.js STAMP).
export const dateMarker = (d = new Date()) => `<!-- at ${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())} -->`;
// A date typed at a heading's end: in brackets, plain, with or without a name before it.
const TYPED_DATE = /\s*\((?:([^(),]+), *)?\d{1,2}\/\d{1,2}(?: \d{1,2}:\d{2})?\)\s*$/;
export const undated = (heading) => heading.replace(TYPED_DATE, (typed, name) => (name ? ` (${name})` : ''));
// notes with a section headed heading, dated, at their end.
export const withSection = (notes, heading, body, level = 2) => `${notes.replace(/\n*$/, '\n')}\n${'#'.repeat(level)} ${heading} ${dateMarker()}\n${trimmed(body)}\n`;
// body as a markdown quote, each line behind "> ".
export const quoted = (body) => trimmed(body).split('\n').map((l) => (l.trim() ? `> ${l}` : '>')).join('\n');
// An Original task that is someone's words: asked (who asked, and when) over the words quoted verbatim.
export const askedOriginal = ({ asked, words }) => `${asked}:\n\n${quoted(words)}`;

const headed = (title, original) => `# ${title}\n\n## Original task\n${original}\n\n`;
// notes with no opening title line.
export const untitled = (notes) => trimmed(trimmed(notes).replace(/^# .*\n?/, ''));
const inSection = (body) => (body ? `${nested(body, 1)}\n` : '');
// A new task's notes: body, the notes file or text it was filed with, under Orchestrator triage, its title line dropped
// for the task's own, and working, what an ask came with, under Working notes; the headings of each go one level down.
export const ledNotes = (title, original, { body = '', working = '' }) => `${headed(title, original)}## Orchestrator triage\n${inSection(untitled(body))}\n## Working notes\n${inSection(trimmed(working))}`;

const TRIAGE = /^## Orchestrator triage\n/m;
// Led notes under title, with summary heading their Orchestrator triage.
export const withTriage = (notes, title, summary) => notes.replace(/^# .*/, () => `# ${title}`).replace(TRIAGE, (heading) => `${heading}${nested(trimmed(summary), 2)}\n`);
// Led notes under title, with original as their Original task.
export const withOriginal = (notes, title, original) => `${headed(title, original)}${notes.slice(notes.search(TRIAGE))}`;
