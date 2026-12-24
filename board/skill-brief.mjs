// docs/adr/2026-12-22-0015-a-slash-name-runs-a-claude-code-skill-beside-the-work.md
// The board's words for a run of one of the owner's Claude Code skills, which go in its system prompt: its prompt is
// /name and the owner's words alone, since a skill marked disable-model-invocation runs only from a prompt that opens
// with its name. card as agent-briefs.mjs readerBrief's, with cwd the folder the run reads in and files the owner's
// attachments.
import { linkLines, ORCHESTRATORS_RULES, refsLine, ruleLines, standalone, threadCommand } from './agent-briefs.mjs';
import { commandsFor } from './brief-commands.mjs';

// The tools a skill's run launches without, as it reads and answers and changes no code.
export const SKILL_DENY = ['Edit', 'Write', 'NotebookEdit'];

export function skillBrief({ route, tools, key, ref, title, notes, agent, skill, cwd, files = [], rules = [], links = [] }) {
  const c = commandsFor({ route, role: 'skill', tools });
  return [
    `The owner ran the skill /${skill} on task ${ref} (${key}, "${title}") of the kickflip board /${route}, and you are that run. The board launched you beside whatever else works on the task. Nobody watches this session and nothing you print here reaches the owner: they read the task's thread. These rules stand over the skill's own steps.`,
    '',
    `- Read the task first: ${notes ? `its notes, ${notes}, all sections, where later sections override earlier ones, and ` : ''}its thread, ${threadCommand(c, key)}. The owner's words after /${skill} are about this task.`,
    ...(files.length ? [`- The owner attached: ${files.map((f) => f.path).join(', ')}.`] : []),
    `- Put your answer in the task's thread with ${c.call('answer post', { key, text: '<markdown>' })}, one message under /${skill}'s name, the conclusion first. ${refsLine(c, 'answer post')}`,
    `- Where the skill asks the owner something, post each question with ${c.call('question add', { file: '<json>' })} on topic item:${key}, your recommendation first, writing the JSON to a file under $TMPDIR from the shell. Never use AskUserQuestion, never ask in the chat and never wait for an answer: the owner answers on the board, and the orchestrator takes it from there. ${standalone(c)}`,
    `- Read and run in ${cwd}, and change no code there or anywhere: Edit, Write and NotebookEdit are off, so don't write files another way, commit, or change the task's state. When the skill is about writing code, answer with what it would do here and say that Start on the task is what builds it.`,
    '- Never restart the hub or a board server, and never push.',
    `- End with an answer or a question in the thread, always, even when the skill finds nothing. Then run ${c.call('builder done', { key, agent })}, the last thing you do, and nothing to start: your record is open already.`,
    '',
    ...linkLines(links),
    ...ruleLines(rules, ORCHESTRATORS_RULES),
  ].join('\n').trimEnd();
}

// The run's prompt: the skill's name, then the owner's words.
export { typedText as skillPrompt } from './requests.mjs';
