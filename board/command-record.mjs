// [Each command is declared once, and its tool and help are made from it](../docs/adr/2026-12-23-0156-each-command-is-declared-once-and-its-tool-and-help-are-made-from-it.md)
// The pieces a board command's record is written from. A record holds everything about its command; runCommand
// (commands.mjs) runs it, mcp-schema.mjs makes its MCP tool and bin/help.mjs its --help. Words are written once: says is
// short and reads in both, more is what only --help adds after it.

/**
 * @typedef {object} Field an argument's or a flag's words and kind
 * @property {'text'|'path'|'switch'|'minutes'|'retired'} kind text: a value; path: a file or folder, which a tool takes
 *   absolute; switch: takes no value; minutes: a whole number; retired: still taken, so that its refusal says what
 *   replaced it, and named in no tool or help
 * @property {string} [says]
 * @property {string} [more]
 * @property {string} [value] how help writes its value, "<text>" by default
 * @property {string[]} [oneOf] the values it takes
 * @property {boolean} [list] it repeats, and run gets its values as a list
 * @property {boolean} [required] a flag its command always needs
 * @property {boolean} [shown] its value is shown as written, so a bare file path there is refused as a slip
 * @property {'owner'|'outside'} [to] who reads its words: owner refuses a question's id, outside (they leave the board)
 *   a task key
 * @property {(flags: any) => string} [said] item set's: the words it adds to the line the command prints
 * @property {string|number} [toolDefault] what a tool call that leaves it out passes
 */
/**
 * @typedef {Field & {name: string, label?: string, optional?: boolean, rest?: boolean, tool?: boolean, task?: boolean}} Arg a positional:
 *   name is the tool's field, label what the CLI calls it. optional, list and rest are the last one's alone; rest is one
 *   text, which the CLI takes as every word left. tool false leaves it to the CLI. task: it names a task, by its key or
 *   the id of an event on one, and what the owner did there unseen refuses the command (refuse-unseen.mjs).
 */
/**
 * @typedef {object} Command
 * @property {string} says what it does: its tool's description, and how its help opens
 * @property {string} [more]
 * @property {boolean} [tool] false: no tool runs it
 * @property {string} [helpHas] what its help has that its tool's description leaves out, which the tool then points to
 * @property {Arg[]} [args]
 * @property {Record<string, Field>} [flags]
 * @property {boolean} [read] it only reads (a tool's readOnlyHint)
 * @property {(site: string, args: string[], flags: any) => any} [names] gives the tasks it changes that neither its
 *   arguments (Arg task), acts nor writes name, such as those a file asks on, for refuse-unseen.mjs to check
 * @property {(flags: any) => boolean} [passes] whether it changes nothing the owner's news could bear on, such as a link,
 *   so it runs while there is some unseen; one that only reads (read) always does
 * @property {boolean} [needsSite] it is refused without --site
 * @property {boolean} [noStore] it reads no card, so it runs without loading the store
 * @property {boolean} [refusesCopy] it builds, lands or calls the hub, which a board copied under another HOME refuses
 * @property {(flags: any) => boolean} [ownWords] whether its words are the caller's own: another's, brought in, are not
 *   checked by who reads them
 * @property {(site: string, args: string[], flags: any) => any} [writes] gives the cards it writes to, which must be
 *   sorted: one still New or Triaging takes nothing until item triage
 * @property {(site: string, args: string[], flags: any, result?: any) => any} [acts] gives the cards the orchestrator
 *   acts on with it, whose taps' working ends (what it does to their messages: message-state.mjs effectOf); there is no
 *   result yet when it is asked before the run
 * @property {(site: string, args: string[], flags: any, result?: any) => any} [said] gives the line it prints before its
 *   own, naming the card and what it did: a board's session adds no text of its own outside a typed prompt, so these
 *   lines are what its terminal shows (../bin/wait-events.mjs QUIET)
 * @property {(site: string, args: string[], flags: any, options?: any) => any} run
 */

/** @typedef {Partial<Field>} More */
/** @type {(says: string, more?: More) => Field} */
export const value = (says, more) => ({ kind: 'text', says, ...more });
/** @type {(says: string, more?: More) => Field} */
export const words = (says, more) => ({ kind: 'text', shown: true, says, ...more });
/** @type {(says: string, more?: More) => Field} */
export const path = (says, more) => ({ kind: 'path', value: '<path>', says, ...more });
/** @type {(says: string, more?: More) => Field} */
export const on = (says, more) => ({ kind: 'switch', says, ...more });
/** @type {(oneOf: string[], says: string, more?: More) => Field} */
export const oneOf = (values, says, more) => ({ kind: 'text', oneOf: values, value: values.join('|'), says, ...more });

/** @type {Arg} */
export const KEY = { ...value('the task, <file>/<id> (hub/T-12)'), name: 'key', label: 'file/id', task: true };
/** @type {Field} */
export const AGENT = value("the agent the record is for: main (the default) or a helper's name", { value: '<name>' });
// docs/adr/2026-12-08-0634-agents-pass-each-pr-issue-or-ticket-as-a-ref-object.md
/** @type {Field} */
export const REF = value('each PR, issue or Linear ticket named, as JSON: {"type":"pr"|"issue"|"linear","project":"owner/repo"|"ENG","id":12}; the words write {ref1}, {ref2} … where each goes, in order, and a bare #12 is refused', { value: "'<json>'", list: true });
/** @type {Field} */
export const MINUTES = { kind: 'minutes', says: 'minutes before the wait gives up (9 by default): call again while it says still waiting' };
