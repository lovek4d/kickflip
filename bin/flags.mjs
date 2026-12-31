// The flags and words of kickflip's commands, read and checked before a command runs, and each command's usage, which is
// the header of ./kickflip.mjs. `kickflip board --site` declares its own (../board/command-flags.mjs).
// [kickflip refuses a flag it doesn't know](../docs/adr/2026-12-31-0008-kickflip-refuses-a-flag-it-doesnt-know.md)
import fs from 'node:fs';

// What follows a flag: a value, nothing (on), or a value it can do without.
/** @typedef {Record<string, 'value' | 'on' | 'optional'>} Takes */
/** @param {'value' | 'on'} kind @param {string[]} names @returns {Takes} */
const each = (kind, ...names) => Object.fromEntries(names.map((name) => [name, kind]));

// join's, which page passes on. title, hub and template are taken so that join can say what replaced them.
/** @type {Takes} */
const JOIN = {
  ...each('value', 'name', 'session', 'port', 'dir', 'cmd', 'description', 'icon', 'color', 'label', 'filter', 'repo', 'title', 'template'),
  ...each('on', 'force', 'hub'),
  watch: 'optional',
};

// null: the command reads its flags itself, and says why it refuses one.
/** @type {Record<string, Takes | null>} */
export const FLAGS = {
  doctor: each('on', 'fix', 'dry-run', 'json'),
  init: each('on', 'dry-run', 'json'),
  join: JOIN,
  board: null,
  page: JOIN,
  handoff: each('value', 'text', 'file', 'label', 'request'),
  mcp: {},
  detach: null,
  attach: {},
  tickets: each('value', 'session', 'file', 'text', 'answers'),
  handshake: {},
  leave: { ...each('value', 'session'), ...each('on', 'force') },
  export: { ...each('value', 'out'), ...each('on', 'hub', 'lean') },
  import: {},
  sessions: each('on', 'json'),
  set: each('value', 'icon', 'color'),
  restart: {},
  url: {},
  tailnet: {},
  link: {},
  devices: {},
  unlink: {},
  unblock: {},
  'sign-out': {},
  logs: each('value', 'lines'),
  update: each('on', 'no-restart'),
  uninstall: {},
  push: { ...each('value', 'kind', 'title', 'body', 'url', 'tag'), ...each('on', 'unseen', 'json') },
  remind: each('value', 'at', 'text'),
  nightly: {},
  notifications: {},
  'codex-share': {},
  'usage-gate': {},
  audit: each('on', 'settings'),
  migrations: {},
  feedback: { ...each('value', 'type', 'title'), ...each('on', 'print') },
  'poll-now': each('on', 'keep-queue'),
};

// How many words each command takes after its name, or null for one that reads them itself and says why it refuses one.
// A count that turns on the first word, or on a flag, is a function of both.
// [A command refuses an extra word](../docs/adr/2026-12-31-0417-a-command-refuses-an-extra-word.md)
/** @type {Record<string, number | null | ((words: string[], args: Record<string, any>) => number)>} */
export const WORDS = {
  doctor: 0,
  init: 0,
  join: null,
  board: null,
  page: 1,
  handoff: 1,
  mcp: 1,
  detach: null,
  attach: null,
  tickets: ([sub]) => (['list', 'read', 'wait'].includes(sub) ? 1 : 2),
  handshake: 1,
  leave: 1,
  export: (_, args) => (args.hub ? 0 : 1),
  import: 1,
  sessions: 0,
  set: 1,
  restart: 1,
  url: 1,
  tailnet: 1,
  link: 0,
  devices: 0,
  unlink: 1,
  unblock: 1,
  'sign-out': 0,
  logs: 1,
  update: 0,
  uninstall: 0,
  push: ([sub]) => (sub === 'log' ? 1 : 0),
  remind: 0,
  nightly: 1,
  notifications: 1,
  'codex-share': 1,
  'usage-gate': ([sub]) => (sub === 'pause-at' ? 2 : 1),
  audit: 0,
  migrations: 0,
  feedback: 0,
  'poll-now': 0,
};

// A word in a flag's place: -5 is not one, nor is - alone.
const isFlag = (word) => word.startsWith('--') || /^-[a-z]\S*$/i.test(word);
// A word after a flag that takes a value is its value unless it is itself a flag, so a value may be words that start
// with dashes.
const isAnotherFlag = (word) => /^(--\S*|-[a-z])$/i.test(word);

// cmd's words after its name. → {args, help, refused}: args holds each flag by name and the other words as args._;
// help is set for --help or -h; refused says why the command must not run.
/** @param {string} cmd @param {string[]} words */
export function readFlags(cmd, words) {
  const takes = FLAGS[cmd];
  /** @type {Record<string, any>} */
  const args = Object.assign(Object.create(null), { _: [] });
  const unknown = new Set();
  let help = false;
  let valueless;
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (!isFlag(word)) { args._.push(word); continue; }
    if (word === '--help' || word === '-h') { help = true; continue; }
    const name = word.slice(2);
    if (!takes) {
      if (word.startsWith('--')) args[name] = true;
      else args._.push(word);
      continue;
    }
    const kind = word.startsWith('--') && Object.hasOwn(takes, name) ? takes[name] : undefined;
    if (!kind) { unknown.add(word); continue; }
    const next = words[i + 1];
    const missing = next === undefined || isAnotherFlag(next);
    if (kind === 'on' || (kind === 'optional' && missing)) args[name] = true;
    else if (missing) valueless ??= word;
    else args[name] = words[++i];
  }
  const limit = WORDS[cmd] ?? null;
  const extra = limit === null ? [] : args._.slice(typeof limit === 'function' ? limit(args._, args) : limit);
  // Flags nobody knows come first: a word after one may be its value.
  const untaken = unknown.size ? [...unknown] : extra;
  const refused = untaken.length ? `${cmd} does not take ${untaken.join(', ')}` : valueless && `${valueless} needs a value`;
  return { args, help, refused };
}

// The lines of kickflip.mjs's header, which help and each command's usage are cut from.
export const header = () => {
  const lines = fs.readFileSync(new URL('./kickflip.mjs', import.meta.url), 'utf8').split('\n').slice(1);
  return lines.slice(0, lines.findIndex((l) => !l.startsWith('//'))).map((l) => l.replace(/^\/\/ ?/, ''));
};

// cmd's blocks of the header: each "  kickflip …" line that names it, alone or among others between bars, with the
// lines indented under it.
/** @param {string} cmd */
export function usageOf(cmd) {
  let shown = false;
  return header().filter((line) => {
    const names = line.match(/^ {2}kickflip (.*)/)?.[1].split(' | ').map((part) => part.split(' ')[0]);
    if (names) shown = names.includes(cmd);
    else if (!line.startsWith('    ')) shown = false;
    return shown;
  }).join('\n');
}
