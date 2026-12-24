#!/usr/bin/env node
// The board CLI: argv into a call of commands.mjs runCommand, its lines printed, and --help from the commands' records.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { BoardError } from '../checks.mjs';
import { SWITCHES, UsageError, commandOf, runCommand } from '../commands.mjs';
import { help, linesOf } from './help.mjs';
import { actorFromEnv, asActor } from '../actor.mjs';

export { intoParts } from '../command-flags.mjs';

// argv up to its first --, past which every word is the command's own (turn -- <command>), flags among them.
const beforeDashes = (argv) => (argv.includes('--') ? argv.slice(0, argv.indexOf('--')) : argv);
const asksHelp = (argv) => beforeDashes(argv).includes('--help');

// → {flags: {<name>: [value, …] | true}, rest, after: the words past --}; main keeps a list only for a flag its command
// repeats.
export function parse(argv) {
  const flags = Object.create(null);
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') return { flags, rest, after: argv.slice(i + 1) };
    if (!a.startsWith('--')) { rest.push(a); continue; }
    const name = a.slice(2);
    if (SWITCHES.has(name)) {
      if (Object.hasOwn(flags, name)) throw new UsageError(`--${name} is given twice`);
      flags[name] = true;
    } else if (i + 1 < argv.length) (flags[name] ||= []).push(argv[++i]);
    else throw new UsageError(`--${name} needs a value`);
  }
  return { flags, rest, after: [] };
}

// The command words of an argv: the leading words, past --site <route>, and past help.
function wordsOf(argv) {
  const words = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--site') i++;
    else if (argv[i].startsWith('-')) break;
    else words.push(argv[i]);
  }
  return words[0] === 'help' ? words.slice(1) : words;
}

const BRIEF_REFUSAL = 'item brief is not a CLI command: call the item_brief MCP tool (key, kind, file; model, skills). With the tool missing, the brief waits until the MCP server is back.';

export async function main(argv, options = {}) {
  try {
    if (!argv.length || argv[0] === 'help' || asksHelp(argv)) { console.log(help(wordsOf(argv))); return 0; }
    const { flags, rest, after } = parse(argv);
    const name = commandOf(rest);
    if (!name) throw new UsageError(rest.length ? `unknown command "${rest.slice(0, 2).join(' ')}"` : 'no command given');
    const { site: routes, ...given } = flags;
    if (routes?.length > 1) throw new UsageError('--site is given twice');
    // docs/adr/2026-12-07-2300-each-thread-line-names-who-acted.md: the command acts as the agent its launch stamped, or
    // the orchestrator.
    const printed = await asActor(actorFromEnv(), () => runCommand(name, [...rest.slice(name.split(' ').length), ...after], given, { route: routes?.[0], options }));
    for (const line of printed) console.log(line);
    return 0;
  } catch (e) {
    if (e instanceof UsageError) {
      const command = commandOf(wordsOf(argv));
      console.error(command ? `${e.message}\n\n${linesOf(command)}` : `${e.message} (kickflip board --site <route> --help lists the commands)`);
      return 2;
    }
    if (e instanceof BoardError) { console.error(e.message); return e.exitCode ?? 1; }
    throw e;
  }
}

// The process entry alone refuses item brief: the item_brief MCP tool runs the same command through runCommand.
async function cliMain(argv, options) {
  if (!asksHelp(argv) && wordsOf(argv).slice(0, 2).join(' ') === 'item brief') {
    console.error(BRIEF_REFUSAL);
    return 1;
  }
  return main(argv, options);
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  process.exitCode = await (await import('../lander.mjs')).cli(process.argv.slice(2), { main: cliMain, parse });
}
