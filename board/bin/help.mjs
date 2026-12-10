// The board CLI's --help (bin/board.mjs): its usage text cut into command blocks, and what one command's help prints.
import { routeRecord } from '../../hub/routes.mjs';
import { COMMANDS, UsageError, commandOf } from '../commands.mjs';

// USAGE's command blocks: a line indented two spaces opens one and deeper lines continue it. A block belongs to the
// longest command its words start with; the prose above the first block heads the index.
export function usageBlocks(USAGE) {
  const lines = USAGE.split('\n');
  const first = lines.findIndex((line) => /^  \S/.test(line));
  const blocks = [];
  for (const line of lines.slice(first)) {
    if (!/^  \S/.test(line)) { blocks.at(-1).lines.push(line); continue; }
    const command = commandOf(line.trim().split(/\s+/));
    if (!command) throw new Error(`USAGE line names no command: ${line}`);
    blocks.push({ command, lines: [line] });
  }
  const bare = Object.keys(COMMANDS).filter((name) => !blocks.some((b) => COMMANDS[b.command] === COMMANDS[name]));
  if (bare.length) throw new Error(`USAGE has no lines for ${bare.join(', ')}`);
  return { head: lines.slice(0, first), blocks };
}
// An alias (install) prints the blocks of the command it names.
export const linesOf = (blocks, command) => blocks.filter((b) => COMMANDS[b.command] === COMMANDS[command]).flatMap((b) => b.lines).join('\n');
// No words: the head and one signature line per command. A command: its blocks in full, then the signature lines of
// the commands under it (builder → builder start, …).
export function help(USAGE, words) {
  const { head, blocks } = usageBlocks(USAGE);
  const index = (of) => [...new Map(of.map((b) => [b.command, `  ${b.lines[0].slice(2).split(/ {2,}/)[0]}`])).values()];
  if (!words.length) return [...head, ...index(blocks), '', 'kickflip board --site <route> <command> --help prints one command in full: its flags, limits and what it prints.'].join('\n');
  const target = [3, 2, 1].map((n) => words.slice(0, n).join(' ')).find((key) => routeRecord(COMMANDS, key) || blocks.some((b) => b.command.startsWith(`${key} `)));
  if (!target) throw new UsageError(`unknown command "${words.join(' ')}"`);
  return [linesOf(blocks, target), ...index(blocks.filter((b) => b.command.startsWith(`${target} `)))].filter(Boolean).join('\n');
}
