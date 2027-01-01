// The prototype records: a topic recorded in data/prototypes.json, served as prototype-<topic>.html from one template
// (board/public/prototype.html, board/server.mjs), whose options one file of the site's draws,
// public/prototypes/<topic>/design.js (docs/adr/2026-11-01-1448-the-board-serves-every-prototype-from-one-template.md,
// docs/adr/2026-12-31-2340-a-prototypes-options-are-one-page.md). Each record's id is its topic
// (docs/adr/2026-11-14-2300-picked-prototypes-draw-in-parallel-and-their-records-merge-by-topic.md). One with a single
// option is shown on its task's thread (showPrototype); several go to the owner as a question to pick from
// (docs/adr/2026-12-22-1902-a-prototype-shows-the-product-and-picking-is-a-layer-on-top.md).
import fs from 'node:fs/promises';
import path from 'node:path';
import { editJSON, readJSON } from './files.mjs';
import { fail, needSite, replacedPage, text } from './checks.mjs';
import { appendThreadLine, loadToChange, readOwner, readThreadLog, threadFile } from './cards.mjs';
import { appendNotes, noteStamp } from './questions.mjs';
import { PROTOTYPE_LINE } from './prototype-rounds.mjs';

const prototypesFile = (site) => path.join(site, 'data', 'prototypes.json');
// The file that draws option key of record proto, under the site's public/prototypes: its design, the one file of all its
// options, or, on a record from before there was one, the option's own.
export const optionFile = (proto, key) => `${proto.topic}/${proto.design ?? `${key}.js`}`;
const optionPath = (site, proto, key) => path.join(site, 'public', 'prototypes', optionFile(proto, key));
// How that one file is written, which prototype add prints with its path, so an agent on any board has it.
const DESIGN_FORMAT = `The file draws every option, as one page:
  export function render(stage, kit) {
    stage.innerHTML = '…';           // the whole design, drawn once
    kit.onOption((key) => { … });    // called now with the option that shows, and again at each switch
  }
A switch changes only what differs, in place: never draw the whole stage again in onOption. What is in more than one option stays the same element, so typed text, focus, open sheets, picks, timers and scroll stay.
A difference that is only looks is a CSS rule: #stage[data-option="B"] .row { … }
Where the options differ in structure, swap that part alone, and draw it from the state the whole page shares, such as text typed in it.
kit also has toast(text), on(target, type, fn) and esc(text). The page's own pill switches the options: draw no switch for them.`;
// What its stage starts with, without --board-scripts and with it.
const PLAIN_STAGE = "The stage starts as a plain page, with no styles. A prototype of an existing app takes its colors from that app.";
const BOARD_STAGE = "The stage has the board page's own stylesheets and scripts, BoardUI and HubUI among them.";
export async function readPrototypes(site) {
  const list = site ? (await readJSON(prototypesFile(site), {})).prototypes : null;
  return Array.isArray(list) ? list : [];
}
// One edit of the records: change(list) → the new list. The sub-agents of one prototype agent record their topics at once.
const changePrototypes = (site, change) => editJSON(prototypesFile(site), async (file) => { file.prototypes = await change(file.prototypes ?? []); });
const prototypeTopic = (v) => (typeof v === 'string' && /^[a-z0-9-]+$/.test(v) ? v : fail(`a prototype topic uses only a-z, 0-9 and "-", not "${v}"`));
function prototypeOption(spec) {
  const m = /^([^:]*):(.*)$/s.exec(spec);
  if (!m || !/^[A-Z]$/.test(m[1])) fail(`--option takes KEY:"Label" with KEY one capital letter, not "${spec}"`);
  const label = text(m[2], `--option ${m[1]}'s label`);
  if (/^[A-Z]\.\s/.test(label)) fail(`--option ${m[1]}'s label starts with "${label.slice(0, 3)}"; the pill shows the label alone, so drop the letter`);
  return { key: m[1], label };
}
// The page of a recorded topic.
const pageOf = (topic) => `prototype-${topic}.html`;
// The topic of a url on a prototype page, whatever its query.
export const pageTopic = (url) => /^prototype-(.+)\.html$/.exec(path.posix.basename(String(url || '').split(/[?#]/)[0]))?.[1];

// boardScripts: its stage loads the board page's own stylesheets and scripts, BoardUI and HubUI among them (prototype-page.mjs
// plainStage, stageScripts).
/** @param {any} site @param {{topic: string, title: string, card?: string, options?: string[], boardScripts?: boolean}} record */
export async function addPrototype(site, { topic, title, card, options = [], boardScripts = false }) {
  needSite(site);
  prototypeTopic(topic);
  text(title, '--title');
  if (!options.length) fail('prototype add needs an --option KEY:"Label" for each option');
  const parsed = options.map(prototypeOption);
  const twice = parsed.find((o, i) => parsed.findIndex((u) => u.key === o.key) !== i);
  if (twice) fail(`--option ${twice.key} is given twice`);
  if (card !== undefined) await loadToChange(site, card);
  if (await fs.stat(path.join(site, 'public', `prototype-${topic}.html`)).then(() => true, () => false)) {
    fail(`public/prototype-${topic}.html is a hand-written page that questions may link; pick another topic`);
  }
  const record = { id: topic, topic, title: title.trim(), ...(card === undefined ? {} : { card }), options: parsed, design: 'design.js', scripts: boardScripts ? 'board' : 'none', at: new Date().toISOString() };
  await changePrototypes(site, (list) => {
    if (list.some((p) => p.topic === topic)) fail(`prototype ${topic} is already recorded; run prototype rm ${topic} first, or pick another topic`);
    return [...list, record];
  });
  return { file: prototypesFile(site), lines: [`page prototype-${topic}.html`, `file ${optionPath(site, record, parsed[0].key)}`, DESIGN_FORMAT, boardScripts ? BOARD_STAGE : PLAIN_STAGE] };
}

export async function listPrototypes(site) {
  needSite(site);
  const list = await readPrototypes(site);
  return { lines: list.length ? list.map((p) => [p.topic, p.title, p.options.map((o) => `${o.key}: ${o.label}`).join(', '), p.card].filter(Boolean).join(' · ')) : ['no prototypes recorded'] };
}

// Its files stay, so a topic recorded again keeps its design.
export async function removePrototype(site, topic) {
  needSite(site);
  await changePrototypes(site, async (list) => {
    if (!list.some((p) => p.topic === topic)) fail(`no prototype "${topic}" is recorded`);
    const { items = [] } = await readOwner(site, { items: [] });
    const open = items.filter((q) => !q.resolved && pageTopic(q.url) === topic).map((q) => q.id);
    if (open.length) fail(`prototype ${topic} backs open question ${open.join(', ')}; resolve ${open.length === 1 ? 'it' : 'them'} first`);
    return list.filter((p) => p.topic !== topic);
  });
  return prototypesFile(site);
}

// Refuses a prototype with a file not written yet; field names what pointed at it.
async function refuseMissingFiles(site, proto, field) {
  for (const { key } of proto.options) {
    const file = optionPath(site, proto, key);
    if (!(await fs.stat(file).then((s) => s.isFile(), () => false))) fail(`${field} ${proto.design ? `prototype ${proto.topic}` : `option ${key}`} has no file yet; write ${file}`);
  }
}

// The prototypes shown on card key's thread, oldest first: its prototype lines.
export const shownOn = async (site, key) => (await readThreadLog(threadFile(site, key))).filter((m) => m.kind === PROTOTYPE_LINE);

// A question's url on a prototype page: ?q=<its id> on a recorded prototype whose options its own are, so the page
// offers them as its pick, or the bare page of a prototype shown on its card, which it only links.
export async function checkPrototype(site, q, name) {
  const page = q.url?.split(/[?#]/)[0];
  if (!page || !path.posix.basename(page).startsWith('prototype-')) return;
  const file = path.posix.basename(page);
  const query = q.url.split('#')[0].split('?').slice(1).join('?');
  const field = `${name}.url`;
  const topic = pageTopic(page);
  const picks = new URLSearchParams(query).get('q');
  if (!picks && q.topic.startsWith('item:') && (await shownOn(site, q.topic.slice(5))).some((m) => m.topic === topic)) return;
  if (picks !== q.id) fail(`${field} must be ${file}?q=${q.id} so the pill can pick`);
  const recorded = (await readPrototypes(site)).find((p) => p.topic === topic);
  if (!recorded) fail(`${field} names ${file}, which is not a recorded prototype; record it with board.mjs prototype add ${topic} --title "…" --option A:"…", then write its file`);
  const keys = recorded.options.map((o) => o.key);
  const ids = q.options.map((o) => o.id);
  const order = ids.map((id) => keys.indexOf(id));
  if (order.some((i, n) => i < 0 || (n > 0 && i < order[n - 1]))) fail(`${name}.options ids ${ids.join(', ')} must be a non-empty subset of the prototype's options in ${file}, in their order: ${keys.join(', ')}`);
  await refuseMissingFiles(site, recorded, field);
}

// A question on a task with a page, a visual or a recorded prototype, either has one as its url or says with
// no_page: true that it is about none; the refusal names the newest.
export async function checkPageLinked(site, q, name) {
  if (q.url || q.no_page) return;
  const key = q.topic.slice(5);
  const visuals = (await readThreadLog(threadFile(site, key))).filter((m) => m.kind === 'visual' && m.link);
  const prototypes = (await readPrototypes(site)).filter((p) => p.card === key);
  const pages = [
    ...visuals.map((m) => ({ at: m.ts, link: m.link, topic: undefined })),
    ...prototypes.map((p) => ({ at: p.at, link: `prototype-${p.topic}.html`, topic: p.topic })),
  ];
  if (!pages.length) return;
  const { link, topic } = pages.reduce((newest, page) => (page.at > newest.at ? page : newest));
  // A prototype not yet shown is linked only by a question that picks from it.
  const picks = topic !== undefined && !(await shownOn(site, key)).some((m) => m.topic === topic);
  fail(`${name} has no url and its task has a page: set url to ${link}${picks ? `?q=${q.id}` : ''} so the sheet links it, or, if it isn't about that page, add "no_page": true`);
}

// `prototype show <file/id> --topic <topic> [--replaces <page>]`: card key's recorded prototype of one option, which
// renderCheck (render-check.mjs checkOptionsRender) refuses unless it renders, as a prototype line on its thread linking
// its page, and a notes section naming its file as the design the build follows. replaces is the page of the
// version before it, another prototype of the card's, which it takes the place of as the design; with none it is a
// prototype of its own, whatever its run showed before. Each show is its own line; an earlier one stays as it was.
// [A prototype's versions work as a visual's do](../docs/adr/2026-12-31-0750-a-prototypes-versions-work-as-a-visuals-do.md)
// → {lines: [its page]}
/** @param {string} site @param {string} key @param {{topic: string, replaces?: string}} shown @param {(site: string, topic: string) => Promise<void>} [renderCheck] */
export async function showPrototype(site, key, { topic, replaces }, renderCheck = async () => {}) {
  needSite(site);
  await loadToChange(site, key);
  const list = await readPrototypes(site);
  const record = list.find((p) => p.topic === topic) || fail(`no prototype "${topic}" is recorded`);
  if (record.card !== key) fail(`prototype ${topic} is recorded for ${record.card ?? 'no task'}, not ${key}; record it with prototype add ${topic} --card ${key}`);
  if (record.options.length > 1) fail(`prototype ${topic} has ${record.options.length} options; several options go to the owner as a question to pick from, its url prototype-${topic}.html?q=<id>`);
  const others = list.filter((p) => p.card === key && p.topic !== topic).map((p) => pageOf(p.topic));
  const earlier = replaces === undefined ? undefined : replacedPage(replaces, others, 'other prototype', key);
  await refuseMissingFiles(site, record, '--topic');
  await renderCheck(site, topic);
  const link = pageOf(topic);
  await appendThreadLine(site, key, { ts: new Date().toISOString(), who: 'claude', kind: PROTOTYPE_LINE, text: record.title, link, topic, ...(earlier ? { replaces: earlier } : {}) });
  await appendNotes(site, key, `Shown prototype (${noteStamp()})`, `Claude showed prototype ${topic}, "${record.title}": ${optionPath(site, record, record.options[0].key)}. It is the design the build follows${earlier ? `, in place of prototype ${pageTopic(earlier)}` : ''}.`);
  return { lines: [link] };
}
