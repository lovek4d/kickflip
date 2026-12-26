// The board CLI's --help (bin/board.mjs), made from each command's record (command-record.mjs): its signature, what it
// does, then a line per argument and flag.
import { routeRecord } from '../../hub/routes.mjs';
import { COMMANDS, RENAMED, declared, unknownCommand } from '../commands.mjs';

const HEAD = `usage: kickflip board --site <route> <command> ...

Writes a kickflip board's data files. --site <route> picks ~/.claude/kickflip/sites/<route>, and its
board.json says where the board's item files live. Without --site, they come from ~/.claude/waves.
Paths resolve under $HOME, so HOME=<dir> points every command at a copy.
A --file argument of - reads stdin.
A new task is keyed T-<n> with no ticket until it goes ready, or until item add or item set --new-ticket makes one or
--ticket links one, in the board's source (GitHub, Linear through Hub's Linear key, or none); a source that can't
make one fails the command. A ticket moves one way, and only one assigned to the owner or made by kickflip: a build's
start → In Progress, --pr, --pushed or a verified build → In Review, the owner's Done → Done. One that can't move prints
"ticket <id>: …" and the change stands. docs/reference.md's Tickets has the rest.

Your words name a PR, issue or Linear ticket only through --ref '<json>', repeated: a command that takes it takes one
for each PR, issue or ticket the words name (the --questions file of thread and reply too), {"type":"pr"|"issue"|"linear","project":
"owner/repo"|"ENG","id":12}, with {ref1}, {ref2} … in the words where each goes, in --ref order. The words are refused
with a placeholder no --ref backs, a --ref no placeholder places, or a PR or issue written bare (#12, repo#12,
owner/repo#12) outside fenced code and URLs; the refusal names the --ref to pass. Task keys (T-12) and Linear ids stay
as written. A thread line keeps its refs; notes, replies to an event and questions get each one written out.

Topic: the orchestrator works on one task at a time, its topic, the only one that reads thinking…. Any of your
commands on a task takes it; your answer there releases it in the same write: a thread line or reply (unless --keep), an
item brief, a question, a builder answer or resume, or item set, item reopen or item review with --text; notes alone don't.
A message you read there reads thinking… until one of those answers it, whatever else you run. Until then a
command that would take another task is refused, and your turn's end is refused once: "checking T-N first, back after" is
answer enough. With --keep the line answers and reads thinking… while you go on, until your next line there, an agent's
start or your turn's end; commands on other tasks don't take them meanwhile.

[flags] on a command: it takes more flags than the line shows.
`.split('\n');
const FOOT = ['', 'kickflip board --site <route> <command> --help prints one command in full: its flags, limits and what it prints.'];

const WIDTH = 118;
// text under lead, wrapped at WIDTH with its later lines indented.
function wrapped(lead, text) {
  const lines = [lead];
  let gap = '   ';
  for (const word of text.split(' ')) {
    if (lines.at(-1).length + gap.length + word.length > WIDTH) lines.push(`      ${word}`);
    else lines.push(`${lines.pop()}${gap}${word}`);
    gap = ' ';
  }
  return lines;
}
// What help says of a command or a field: its short words, then what only help adds.
/** @param {{says?: string, more?: string}} field */
const wordsOf = ({ says, more }) => (more ? `${says}${/[.!?]$/.test(says) ? '' : '.'} ${more}` : says);
/** @param {import('../command-record.mjs').Arg} arg */
const labelOf = (arg) => (arg.oneOf ? arg.value : (arg.label ?? arg.name).split('|').map((one) => `<${one}>`.replace('<file/id>', '<file>/<id>').replace('<file[/id]>', '<file>[/<id>]')).join('|'));
/** @param {string} flag @param {import('../command-record.mjs').Field} field */
function usageOf(flag, field) {
  const given = field.kind === 'switch' ? `--${flag}` : `--${flag} ${field.value ?? (field.kind === 'minutes' ? '<min>' : '<text>')}`;
  return `${field.required ? given : `[${given}]`}${field.list ? '…' : ''}`;
}
const fieldsOf = ({ flags = {} }) => Object.entries(flags).filter(([, field]) => field.kind !== 'retired');

// The command's one line in an index, which says [flags] for the ones it can do without.
/** @param {string} name @param {import('../command-record.mjs').Command} command */
const signatureOf = (name, command) => `  ${[
  name, ...(command.args || []).map((arg) => { const label = `${labelOf(arg)}${arg.list ? '…' : ''}`; return arg.optional ? `[${label}]` : label; }),
  ...fieldsOf(command).filter(([, field]) => field.required).map(([flag, field]) => usageOf(flag, field)),
  ...(fieldsOf(command).some(([, field]) => !field.required) ? ['[flags]'] : []),
].join(' ')}`;

/** @param {string} name @param {import('../command-record.mjs').Command} command */
export const recordLines = (name, command) => [
  ...wrapped(signatureOf(name, command), wordsOf(command)),
  ...(command.args || []).flatMap((arg) => wrapped(`    ${labelOf(arg)}`, wordsOf(arg))),
  ...fieldsOf(command).flatMap(([flag, field]) => wrapped(`    ${usageOf(flag, field)}`, wordsOf(field))),
];
// A command's lines by any name it takes: an alias (install) prints the command it names.
export const linesOf = (name) => {
  const [first, command] = declared().find(([, one]) => one === COMMANDS[name]);
  return recordLines(first, command).join('\n');
};

// No words: the head and one signature line per command. A command: its lines in full, then the signature lines of the
// commands under it (builder → builder start, …).
export function help(words) {
  const index = (under) => declared().filter(([name]) => name.startsWith(under)).map(([name, command]) => signatureOf(name, command));
  if (!words.length) return [...HEAD, ...index(''), ...FOOT].join('\n');
  const target = routeRecord(RENAMED, words.slice(0, 2).join(' ')) ? null : [3, 2, 1].map((n) => words.slice(0, n).join(' ')).find((key) => routeRecord(COMMANDS, key) || index(`${key} `).length);
  if (!target) throw unknownCommand(words);
  return [...(routeRecord(COMMANDS, target) ? [linesOf(target)] : []), ...index(`${target} `)].join('\n');
}
