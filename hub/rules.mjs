// Rules: the owner's standing instructions to a board's agents
// (docs/adr/2026-10-29-1639-rules-live-on-settings-at-hub-and-board-level.md,
// [Each rule says which agents it's for](../docs/adr/2026-12-31-2045-each-rule-says-which-agents-its-for.md)). A rule is
// {id, text, by, at, edited?, for?}: by is "owner", or "claude" when Claude codified it on the owner's word; at is when it
// was added and edited when it was last reworded; for lists the AUDIENCES told it, absent for everyone. Hub rules are
// `rules` in ~/.claude/kickflip/settings.json and apply to every board; a board's own are `rules` in its board.json.
// bin/wait-events.mjs prints the orchestrator's of both after each event.
import fs from 'node:fs';
import { read as readSettingsFile, update as updateSettings, settingsFile } from '../shared/hub-settings.mjs';
import { takesEntry } from '../board/made.mjs';
import { dropRuleDrafts } from './draft-routes.mjs';

const RULE_BY = ['owner', 'claude'];
// Who a rule can be for: the board's orchestrator, its builders with their helpers, and its planners, every kind of agent
// that plans (board/agent-kinds.mjs).
export const AUDIENCES = ['orchestrator', 'builders', 'planners'];
export const RULE_MAX = 400;
const RULES_MAX = 50;

export class RuleError extends Error {
  status = 400;
}
const fail = (msg) => { throw new RuleError(msg); };

// A rule is one line, since the watcher prints each as `rule <scope> <text>`.
export function ruleText(v, name = 'a rule') {
  const t = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
  if (!t) fail(`${name} must be non-empty text`);
  if (t.length > RULE_MAX) fail(`${name} has ${t.length} characters; a rule takes at most ${RULE_MAX}`);
  return t;
}

const isRule = (r) => typeof r?.id === 'string' && typeof r.text === 'string' && r.text.trim() !== '';
// The rules a settings.json or board.json holds; a hand-edited entry without an id or text is skipped.
export const rulesOf = (config) => (Array.isArray(config?.rules) ? config.rules.filter(isRule) : []);

// The rules of a list that audience is told, one of AUDIENCES.
export const rulesFor = (rules, audience) => rules.filter((r) => !r.for || r.for.includes(audience));
// A list of AUDIENCES as a rule keeps it: in their order, and undefined for everyone, which is none of them or all.
function audienceOf(v, name) {
  if (!Array.isArray(v) || v.some((a) => !AUDIENCES.includes(a))) fail(`${name} takes ${AUDIENCES.join(', ')}, or none for everyone`);
  const to = AUDIENCES.filter((a) => v.includes(a));
  return to.length % AUDIENCES.length ? to : undefined;
}
export const audienceWord = (rule) => rule.for?.join(',') ?? 'everyone';

const newId = () => 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
const ruleId = (v) => (typeof v === 'string' && /^[\w-]{1,40}$/.test(v) ? v : fail(`a rule id is letters, digits, "_" and "-", not "${v}"`));
const room = (list, more = 1) => (list.length + more <= RULES_MAX ? list : fail(`a list takes at most ${RULES_MAX} rules`));

const forWhom = (to) => (to ? { for: to } : {});
// old with the text and audience given, each undefined as it stays; old itself when neither changes it. It keeps its
// author: "Added by Claude" stays true of a rule the owner reworded.
function revised(old, { text, for: to }, now, name) {
  const words = text === undefined ? old.text : ruleText(text, name.text);
  const { for: had, ...rest } = old;
  const whom = to === undefined ? had : audienceOf(to, name.for);
  if (words === old.text && audienceWord({ for: whom }) === audienceWord(old)) return old;
  return { ...rest, text: words, ...(words === old.text ? {} : { edited: now.toISOString() }), ...forWhom(whom) };
}

export function addRule(list, { text, by = 'owner', for: to = [] }, now = new Date()) {
  if (!RULE_BY.includes(by)) fail(`--by takes ${RULE_BY.join(' or ')}`);
  const rule = { id: newId(), text: ruleText(text, '--text'), by, at: now.toISOString(), ...forWhom(audienceOf(to, '--for')) };
  return { rules: [...room(list), rule], rule };
}

// → {rules, rule, dropped: the AUDIENCES no longer told it}
export function editRule(list, id, change, now = new Date()) {
  const old = list.find((r) => r.id === ruleId(id)) || fail(`no rule "${id}"`);
  const rule = revised(old, change, now, { text: '--text', for: '--for' });
  const told = (r) => AUDIENCES.filter((a) => rulesFor([r], a).length);
  return { rules: list.map((r) => (r === old ? rule : r)), rule, dropped: told(old).filter((a) => !told(rule).includes(a)) };
}

export function removeRule(list, id) {
  const old = list.find((r) => r.id === ruleId(id)) || fail(`no rule "${id}"`);
  return { rules: list.filter((r) => r !== old), rule: old };
}

// A rules editor's save: `incoming` is the list it shows, [{id?, text?, for?}] in order, and `base` the ids it loaded. A
// known rule changes by what its entry names, so one with neither text nor for stays as the list holds it, and one removed
// elsewhere since stays removed unless its entry has text. One without a known id is the owner's new rule. A rule
// added elsewhere since the page loaded (not in base) stays, after the page's, and so does one the page removed or
// changed before its last change elsewhere (made.mjs takesEntry). → {rules, changed: whether the list differs}
export function applyRules(list, incoming, base = [], now = new Date()) {
  if (!Array.isArray(incoming)) fail('rules must be a JSON array');
  if (!Array.isArray(base) || base.some((id) => typeof id !== 'string')) fail('base must be a JSON array of rule ids');
  const known = new Map(list.map((r) => [r.id, r]));
  const kept = new Set();
  const rules = incoming.flatMap((r, i) => {
    if (!r || typeof r !== 'object' || Object.keys(r).some((k) => !['id', 'text', 'for'].includes(k))) fail(`rules[${i}] takes only id, text and for`);
    const name = { text: `rules[${i}].text`, for: `rules[${i}].for` };
    const again = kept.has(r.id);
    const old = r.id === undefined || again ? null : known.get(ruleId(r.id));
    if (old) {
      kept.add(old.id);
      const next = revised(old, r, now, name);
      return (r.text !== undefined || r.for !== undefined) && takesEntry(old.id) ? next : old;
    }
    if (r.id !== undefined && r.text === undefined) return [];
    const text = ruleText(r.text, name.text);
    const to = audienceOf(r.for ?? [], name.for);
    if (r.id !== undefined && !again && !takesEntry(r.id)) return [];
    return { id: r.id && !again ? r.id : newId() + i.toString(36), text, by: 'owner', at: now.toISOString(), ...forWhom(to) };
  });
  const loaded = new Set(base);
  for (const r of list) if (!kept.has(r.id) && !(loaded.has(r.id) && takesEntry(r.id))) rules.push(r);
  return { rules: room(rules, 0), changed: rules.length !== list.length || rules.some((r) => known.get(r.id) !== r) };
}

// What a change of list from before to after changes for the orchestrator, as a `rules` event says it, or null for
// nothing: a rule moved to it is added, and one moved off it removed.
/** @returns {{added: string[], edited: {from: string, to: string}[], removed: string[]} | null} */
export function orchestratorChanges(before, after) {
  const [had, has] = [before, after].map((list) => new Map(rulesFor(list, 'orchestrator').map((r) => [r.id, r.text])));
  const changes = {
    added: [...has].filter(([id]) => !had.has(id)).map(([, text]) => text),
    edited: [...has].filter(([id, text]) => had.has(id) && had.get(id) !== text).map(([id, text]) => ({ from: had.get(id), to: text })),
    removed: [...had].filter(([id]) => !has.has(id)).map(([, text]) => text),
  };
  return Object.values(changes).some((c) => c.length) ? changes : null;
}

export const readHubRules = () => rulesOf(readSettingsFile());
// Rewrites `rules` alone; every other key of settings.json stays as it is on disk now. readSettingsFile reads a
// broken file as {}, so one that doesn't parse is refused rather than replaced.
export async function writeHubRules(rules) {
  const file = settingsFile();
  let raw = null;
  try { raw = fs.readFileSync(file, 'utf8'); } catch {}
  if (raw !== null) { try { JSON.parse(raw); } catch { fail(`${file} is not valid JSON; fix it before changing the hub rules`); } }
  await updateSettings((settings) => ({ ...settings, rules }), undefined, {}, ['rules']);
  await dropRuleDrafts(rules);
}

// The watcher's lines, without its `rule ` lead: `<scope> <text>` for each hub rule, then each board rule. A
// hand-edited rule with line breaks still prints as one line.
const flat = (t) => t.replace(/\s+/g, ' ').trim();
export const ruleLines = (hub, board) => [...hub.map((r) => `hub ${flat(r.text)}`), ...board.map((r) => `board ${flat(r.text)}`)];
