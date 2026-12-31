// The prototype records: a topic recorded in data/prototypes.json, served as prototype-<topic>.html from one template
// (board/public/prototype.html, board/server.mjs), whose options are the site's public/prototypes/<topic>/<KEY>.js
// (docs/adr/2026-11-01-1448-the-board-serves-every-prototype-from-one-template.md). Each record's id is its topic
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
export const prototypeOptionFile = (site, topic, key) => path.join(site, 'public', 'prototypes', topic, `${key}.js`);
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

// boardScripts: its stage loads the board page's own scripts, BoardUI and HubUI among them (prototype-page.mjs stageScripts).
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
  const record = { id: topic, topic, title: title.trim(), ...(card === undefined ? {} : { card }), options: parsed, scripts: boardScripts ? 'board' : 'none', at: new Date().toISOString() };
  await changePrototypes(site, (list) => {
    if (list.some((p) => p.topic === topic)) fail(`prototype ${topic} is already recorded; run prototype rm ${topic} first, or pick another topic`);
    return [...list, record];
  });
  return { file: prototypesFile(site), lines: [`page prototype-${topic}.html`, ...parsed.map((o) => `option ${o.key} ${prototypeOptionFile(site, topic, o.key)}`)] };
}

export async function listPrototypes(site) {
  needSite(site);
  const list = await readPrototypes(site);
  return { lines: list.length ? list.map((p) => [p.topic, p.title, p.options.map((o) => `${o.key}: ${o.label}`).join(', '), p.card].filter(Boolean).join(' · ')) : ['no prototypes recorded'] };
}

// The option files stay, so a topic recorded again keeps them.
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

// Refuses an option of topic's that has no file yet; field names what pointed at it.
async function refuseMissingOptions(site, topic, prototypeOptions, field) {
  for (const { key } of prototypeOptions) {
    const file = prototypeOptionFile(site, topic, key);
    if (!(await fs.stat(file).then((s) => s.isFile(), () => false))) fail(`${field} option ${key} has no file yet; write ${file}`);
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
  if (!recorded) fail(`${field} names ${file}, which is not a recorded prototype; record it with board.mjs prototype add ${topic} --title "…" --option A:"…", then write its option files`);
  const keys = recorded.options.map((o) => o.key);
  const ids = q.options.map((o) => o.id);
  const order = ids.map((id) => keys.indexOf(id));
  if (order.some((i, n) => i < 0 || (n > 0 && i < order[n - 1]))) fail(`${name}.options ids ${ids.join(', ')} must be a non-empty subset of the prototype's options in ${file}, in their order: ${keys.join(', ')}`);
  await refuseMissingOptions(site, topic, recorded.options, field);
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
// its page, and a notes section naming its option's file as the design the build follows. replaces is the page of the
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
  await refuseMissingOptions(site, topic, record.options, '--topic');
  await renderCheck(site, topic);
  const link = pageOf(topic);
  await appendThreadLine(site, key, { ts: new Date().toISOString(), who: 'claude', kind: PROTOTYPE_LINE, text: record.title, link, topic, ...(earlier ? { replaces: earlier } : {}) });
  await appendNotes(site, key, `Shown prototype (${noteStamp()})`, `Claude showed prototype ${topic}, "${record.title}": ${prototypeOptionFile(site, topic, record.options[0].key)}. It is the design the build follows${earlier ? `, in place of prototype ${pageTopic(earlier)}` : ''}.`);
  return { lines: [link] };
}
