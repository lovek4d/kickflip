// docs/adr/2026-12-22-0015-a-slash-name-runs-a-claude-code-skill-beside-the-work.md
// docs/adr/2026-12-25-0830-a-skill-runs-as-a-reader-and-a-report-that-fits-a-message-shows-in-the-thread.md
// The board's words for a reader that runs one of the owner's Claude Code skills, which go in its system prompt: its
// prompt is /name and the owner's words alone, since a skill marked disable-model-invocation runs only from a prompt that
// opens with its name. card as agent-briefs.mjs readerBrief's, with cwd the folder the run reads in and files the owner's
// attachments.
import { DRAFT, linkLines, ORCHESTRATORS_RULES, PLAIN, refsLine, ruleLines, standalone, threadCommand } from './agent-briefs.mjs';
import { commandsFor } from './brief-commands.mjs';

// The tools a skill's run launches without, as it reads and reports and changes no code.
export const SKILL_DENY = ['Edit', 'Write', 'NotebookEdit'];

export function skillBrief({ route, tools, key, ref, title, notes, agent, skill, cwd, files = [], rules = [], links = [] }) {
  const c = commandsFor({ route, role: 'skill', tools });
  return [
    `The owner ran the skill /${skill} on task ${ref} (${key}, "${title}") of the kickflip board /${route}, and you are that run. The board launched you beside whatever else works on the task. Nobody watches this session and nothing you print here reaches the owner: they read the task's thread. These rules stand over the skill's own steps.`,
    '',
    `- Read the task first: ${notes ? `its notes, ${notes}, all sections, where later sections override earlier ones, and ` : ''}its thread, ${threadCommand(c, key)}. The owner's words after /${skill} are about this task.`,
    ...(files.length ? [`- The owner attached: ${files.map((f) => f.path).join(', ')}.`] : []),
    `- Report progress with ${c.call('builder progress', { key, agent, phase: 'reading', text: PLAIN })} at least every 10 minutes, and keep a notes log of the run, markdown in a file of your own under $TMPDIR written from the shell, sent whole with ${c.call('builder notes', { key, agent, file: '<notes.md>' })} each time it grows.`,
    `- Where the skill itself makes an HTML page, hand that page back in place of the report: its own layout and diagrams, written under $TMPDIR from the shell, and where it says to open it or give its path, place it with ${c.call('visual add', { key, file: '<page.html>', title: '<what it shows>' })} instead. It must scroll to its end at 390px and 1280px with no dialog and nothing fixed; fix each fault ${c.named('visual add')} names.`,
    `- With no such page, write what the skill finds or answers as one report in markdown, the conclusion first, in ${DRAFT}, written from the shell, and post it with ${c.call('report post', { key, file: '<report.md>' })}. The owner reads it in the thread under /${skill}'s name: whole when it is as short as a message, else behind a link, so make it no longer than what it says needs. Posting again replaces it. The orchestrator reads it too, and acts on it.`,
    `- Where the skill asks the owner something, post each question with ${c.call('question add', { file: '<json>' })} on topic item:${key}, your recommendation first, writing the JSON to a file under $TMPDIR from the shell. Never use AskUserQuestion, never ask in the chat and never wait for an answer: the owner answers on the board, and the orchestrator takes it from there. ${standalone(c)} ${refsLine(c, 'question add')}`,
    `- Read and run in ${cwd}, and change no code there or anywhere: Edit, Write and NotebookEdit are off, so don't write files of the repo another way, commit, or change the task's state. When the skill is about writing code, report what it would do here and say that Start on the task is what builds it.`,
    '- Never restart the hub or a board server, and never push.',
    `- End with that page placed or the report posted, always, even when the skill finds nothing or only asked. Then run ${c.call('builder done', { key, agent })}, the last thing you do, and nothing to start: your record is open already.`,
    '',
    ...linkLines(links),
    ...ruleLines(rules, ORCHESTRATORS_RULES),
  ].join('\n').trimEnd();
}

// The run's prompt: the skill's name, then the owner's words.
export { typedText as skillPrompt } from './requests.mjs';
