// [A new brief can resume an earlier agent of its kind](../docs/adr/2026-12-30-1845-a-new-brief-can-resume-an-earlier-agent-of-its-kind.md)
// The words an earlier grill, prototype, reader or skill run's session is resumed with for a new round: the
// orchestrator's new brief, that files may have changed, the pages it made, and the commands of the new run's record. How
// the work itself is done stands in the brief that session started from.
import { DRAFT, notesStep, pageStep, progressStep, requestLine, runOf, threadCommand } from './agent-briefs.mjs';
import { READER } from './agent-kinds.mjs';
import { commandsFor } from './brief-commands.mjs';

// How each kind posts the next version of a page it made. A grill places its pages as a reader does.
const nextVersion = (c, kind) => (kind === 'prototype'
  ? `a prototype's under a topic of its own, one option shown with ${c.flag('prototype show', 'replaces', '<page>')}, the one it changes, and several as a question whose round_of names the one they follow; any other page with ${c.flag('visual add', 'replaces', '<page>')}, the one it changes`
  : `placed with ${c.flag('visual add', 'replaces', '<page>')}, the one it changes`);

// card is headless.mjs launchFacts', role its tools' (mcp-tools.mjs ROLES), pages the links of those the session's runs
// posted, and visuals the task's.
export function roundBrief({ route, tools, key, ref, title, notes, kind, agent, skill, brief, text, files = [], asks = [], pages, visuals }, role) {
  const c = commandsFor({ route, role, tools });
  const { named, past } = runOf(agent);
  const opens = [
    `The board resumes you for a new round on task ${ref} (${key}, "${title}"): the orchestrator wrote another brief, which follows from what you did. It is a run of its own, and what you posted before stands.`,
    '',
  ];
  const changed = `Files may have changed since you last read them, the code, the task's notes${notes ? ` (${notes})` : ''} and its thread (${threadCommand(c, key)}) among them: read what is new, and read a file again before you rely on it or change it.`;
  const repage = pages.length ? [`You made ${pages.join(', ')}. Where the brief changes one, change that page rather than draw it anew, and post it as its next version: ${nextVersion(c, kind)}.`] : [];
  // A skill's run gets the board's words, this run's commands among them, in its system prompt (skill-brief.mjs).
  if (skill) return [...opens, `The brief, for /${skill}:`, '', text, '', changed, ...repage, 'Post one report for this round, and finish, as the board\'s rules say.'].join('\n');
  return [
    ...opens,
    ...(kind === READER ? [] : past),
    `The brief, its notes section "${brief.heading}":`, '', brief.text, '',
    changed,
    ...repage,
    ...(text ? [`The owner wrote, asking for it: "${text}"`] : []),
    ...(files.length ? [`The owner attached: ${files.map((f) => f.path).join(', ')}.`] : []),
    ...(asks.length ? ["The owner's requests, one prototype each:", ...asks.map(requestLine)] : []),
    '',
    `This run has a record of its own, so its commands ${named ? `take agent ${named}` : 'take no agent'}, whatever your earlier ones took:`,
    `1. Run ${c.call('builder start', { key, kind, agent: named })}. If it refuses, stop.`,
    notesStep(c, key, named),
    `2. Do what the brief asks, by the steps and rules you started with.${brief.skills?.length ? ` Run ${brief.skills.map((s) => `\`${s}\``).join(', ')} for it, each invoked with the Skill tool.` : ''}`,
    progressStep(c, key, named),
    ...(kind !== READER ? [] : brief.report === 'page' ? pageStep(c, key, visuals)
      : [`4. Give the report in markdown, the conclusion first, written in ${DRAFT} and posted with ${c.call('report post', { key, file: '<report.md>' })}.`]),
    '',
    `To finish, run ${c.call('builder done', { key, agent: named })}.`,
  ].join('\n');
}
