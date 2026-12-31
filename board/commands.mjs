// [Each command is declared once, and its tool and help are made from it](../docs/adr/2026-12-23-0156-each-command-is-declared-once-and-its-tool-and-help-are-made-from-it.md)
// The board's commands, apart from the argv that names them: each is a record (command-record.mjs) in its group's file,
// and runCommand checks a call's arguments and flags and runs it. The CLI (bin/board.mjs main) parses argv into a call;
// the board server's MCP endpoint (mcp.mjs) maps a tool's input onto one. Both print or return the lines it gives.
// [The board CLI loads only what its command runs](../docs/adr/2026-12-09-2100-the-board-cli-loads-only-what-its-command-runs.md).
import { routeRecord } from '../hub/routes.mjs';
import { actorNow } from './actor.mjs';
import { BOARD_COMMANDS } from './board-commands.mjs';
import { BUILDER_COMMANDS } from './builder-commands.mjs';
import { inCause } from './cause.mjs';
import { UsageError, checkInputs, flagsOf } from './command-flags.mjs';
import { loadStore, store } from './command-store.mjs';
import { siteDir } from './files.mjs';
import { ITEM_COMMANDS } from './item-commands.mjs';
import { LAND_COMMANDS } from './land-commands.mjs';
import { PR_COMMANDS } from './pr-commands.mjs';
import { QUESTION_COMMANDS } from './question-commands.mjs';
import { REPORT_COMMANDS } from './report-commands.mjs';
import { SLACK_COMMANDS } from './slack-commands.mjs';
import { THREAD_COMMANDS } from './thread-commands.mjs';
import { TURN_COMMANDS } from './turn-commands.mjs';

export { UsageError };

// An alias (install, artifact add) is the record of the command it names.
/** @type {Record<string, import('./command-record.mjs').Command>} */
export const COMMANDS = {
  ...THREAD_COMMANDS, ...QUESTION_COMMANDS, ...ITEM_COMMANDS, ...BUILDER_COMMANDS, ...LAND_COMMANDS, ...TURN_COMMANDS,
  ...PR_COMMANDS, ...SLACK_COMMANDS, ...BOARD_COMMANDS, ...REPORT_COMMANDS,
};
// Each command once, by the name it was declared under: → [name, record]
export const declared = () => Object.entries(COMMANDS).filter(([name, command]) => Object.keys(COMMANDS).find((other) => COMMANDS[other] === command) === name);

// The flags that take no value: argv's --<name> alone, an MCP tool's true. argv is read before its command is known, so
// a name is a switch on every command that takes it or on none. --blocked is one too, though no command takes it, so
// its refusal (command-flags.mjs flagsOf) names what to pass instead, and --skill, which went with a renamed command
// (RENAMED), so that its new name is what the call is refused with.
const namesOf = (isSwitch) => new Set(Object.values(COMMANDS).flatMap(({ flags = {} }) => Object.keys(flags).filter((flag) => (flags[flag].kind === 'switch') === isSwitch)));
export const SWITCHES = namesOf(true).add('blocked').add('skill');
const both = [...namesOf(false)].filter((flag) => SWITCHES.has(flag));
if (both.length) throw new Error(`${both.map((flag) => `--${flag}`).join(', ')} takes a value on one command and none on another`);

// The command a call's leading words name, the longest of up to three.
export const commandOf = (words) => [3, 2, 1].map((n) => words.slice(0, n).join(' ')).find((key) => routeRecord(COMMANDS, key));

// The commands that were renamed, by their old names, which a session that learned them before still calls.
/** @type {Record<string, string>} */
export const RENAMED = { 'builder stop': 'agent stop' };
// The refusal of words that name no command, which gives a renamed one's new name.
export const unknownCommand = (words) => {
  const old = Object.keys(RENAMED).find((name) => `${words.join(' ')} `.startsWith(`${name} `));
  return new UsageError(old ? `${old} is now ${RENAMED[old]}: ${RENAMED[old]} <file>/<id> stops any agent the board runs on the task` : `unknown command "${words.join(' ')}"`);
};

// Runs the command name with its positional args and flags ({<name>: [value, …] | true}, as argv's --<name> gives
// them) on the board at route (none: the waves), or on the board in the folder site, as its own server calls it.
// Refuses bad arguments with UsageError and what the board refuses with BoardError. options: a test's
// clock or runner. → the lines it prints: the one naming the card and what it did (the record's said), then its own.
/** @param {string} name @param {string[]} args @param {Record<string, any>} flags @param {{route?: string, site?: string, options?: any}} [on] */
export const runCommand = (name, args, flags, on = {}) => inCause(name, () => runNamed(name, args, flags, on));
/** @param {string} name @param {string[]} args @param {Record<string, any>} flags @param {{route?: string, site?: string, options?: any}} on */
async function runNamed(name, args, flags, { route, site: dir, options = {} }) {
  const command = routeRecord(COMMANDS, name);
  if (!command) throw unknownCommand([name]);
  const { args: params = [], flags: fields = {}, run, noStore, writes, acts, said } = command;
  const last = params.at(-1);
  if (last?.rest && args.length > params.length) args = [...args.slice(0, params.length - 1), args.slice(params.length - 1).join(' ')];
  if (args.length < params.length - (last?.optional ? 1 : 0) || (!last?.list && args.length > params.length)) throw new UsageError(`${name} takes ${params.map((p) => `<${p.label ?? p.name}>`).join(' ') || 'no arguments'}`);
  const opts = flagsOf(name, fields, flags);
  checkInputs(fields, opts);
  if (command.needsSite && dir === undefined && route === undefined) throw new UsageError(`${name} needs --site <route>`);
  if (!noStore) await loadStore();
  const site = dir ?? (route === undefined ? null : await siteDir(route));
  // docs/adr/2026-12-08-0430-a-board-copied-under-another-home-runs-inert.md (settings.mjs copyLine)
  if (site && command.refusesCopy) await store.refuseCopy(site);
  const began = site && !noStore && new Date().toISOString();
  // A lander's own commands act on its record (builder-news.mjs landerAgent).
  if (began && opts.agent === undefined) Object.assign(opts, await store.landerAgent(site, name, args[0], opts.dir));
  // docs/adr/2026-11-24-2100-outside-text-cites-only-external-refs-and-a-subject-ends-with-its-ticket.md: words that
  // leave the board cite a ticket, PR or commit. review post's file, a builder's --body-file and a reply into Slack are
  // checked where they're read.
  const wordsTo = (reader) => Object.keys(fields).filter((flag) => fields[flag].to === reader).map((flag) => opts[flag]);
  if (began && (command.ownWords?.(opts) ?? true)) await store.refuseQuestionIds(site, wordsTo('owner'));
  if (began) await store.refuseCites(site, wordsTo('outside'));
  if (began && writes) await store.refuseInIntake(site, await writes(site, args, opts));
  if (began) await store.refuseLeaving(site, name, args, opts, acts);
  if (began) await store.refuseUnseen(site, command, args, opts);
  if (began) await store.refuseUnrepliedAnswer(site, name, args, opts);
  /** @type {{key: string, on: string}[]} */
  const ended = [];
  const result = began ? await store.gatherEnded(ended, () => run(site, args, opts, options)) : await run(site, args, opts, options);
  const actedOn = site && acts ? await acts(site, args, opts, result) : [];
  if (actedOn.length) await store.markActedOn(site, actedOn);
  if (began) await store.topicAfter(site, name, args, opts, actedOn, began);
  const line = said && await said(site, args, opts, result);
  // The ask was the orchestrator's, so it alone hears that its command ended one.
  const asks = actorNow().role === 'orchestrator' ? await Promise.all(ended.map(async ({ key, on }) => store.endedWords(await store.cardName(site, key), on))) : [];
  return [line, ...((typeof result === 'object' && result?.lines) || []), ...asks].filter(Boolean);
}
