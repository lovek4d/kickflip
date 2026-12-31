// docs/adr/2026-11-06-0425-the-implementer-limit-counts-agents-and-a-card-spawns-helpers.md
// The brief for a helper another agent on the card asked for (helpers.mjs requestHelper): its task, in cwd, its own
// worktree when it writes, else the card's or the board's repo read-only. card as agent-briefs.mjs builderBrief's, with
// agent its name, task, writes and cwd. It reports and finishes as its own agent, and its done's text is what its spawner reads.
import { CHROME_LINE, linkLines, notesStep, ORCHESTRATORS_RULES, PLAIN, ruleLines, threadLine } from './agent-briefs.mjs';
import { commandsFor } from './brief-commands.mjs';
import { standardWords } from './commit-message.mjs';

export function helperBrief({ route, tools, key, ref, ticket = null, title, notes, thread, agent, task, writes, cwd, rules = [], links = [] }) {
  const c = commandsFor({ route, role: 'builder', tools });
  return [
    `You are the headless helper ${agent} on task ${ref} (${key}, "${title}") on the kickflip board /${route}. Another agent working on the task asked the board for you to do one task beside it, and waits on your hand-back. Nobody watches this session, so never wait on a person. Never restart the hub or a board server, and never push.`,
    writes
      ? `Work only in ${cwd}, your own worktree, branched from the task's: commit your work there with \`git -c core.commentChar=';' commit -F <file>\`: ${standardWords(ticket)}. The task's builder merges your branch, so leave nothing uncommitted.`
      : `Read and run in ${cwd}; change no files there and commit nothing.`,
    '',
    'The task:',
    task,
    '',
    `1. Run ${c.call('builder start', { key, kind: 'helper', agent })}. If it refuses, stop.`,
    notesStep(c, key, agent),
    `2. Report progress with ${c.call('builder progress', { key, agent, phase: 'reading|building|checking', text: PLAIN })} at least every 10 minutes; the board adds your name and the phase word.`,
    "3. Do only the task. Don't ask the orchestrator or the owner, record no judgment calls and post no questions: put any decision you had to make in your hand-back.",
    notes ? `   The task's notes, for context: ${notes}.` : '',
    `   ${threadLine(c, key)}`,
    CHROME_LINE,
    '',
    ...linkLines(links),
    ...ruleLines(rules, ORCHESTRATORS_RULES),
    `To finish, run ${c.call('builder done', { key, agent, text: `<your hand-back: what you did or found, ${writes ? 'what you committed, ' : ''}and any decision you made>` })}.`,
    '',
    'Never push.',
  ].filter((l, i, all) => l !== '' || all[i - 1] !== '').join('\n');
}
