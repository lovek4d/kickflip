// What an agent posts to a card's thread from a file: any agent's page (visual add), a reader's or a skill's report
// (report post) and a past reader's written answer (answer post). None starts or closes a run, so none lives in runs.mjs.
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { actorNow } from './actor.mjs';
import { ANSWER, BRIEF_KINDS, PAST_READERS, REPORT, rowOf, VISUAL } from './agent-kinds.mjs';
import { agentName } from './agent-names.mjs';
import { fail, needSite, pageUrl, text } from './checks.mjs';
import { appendThreadLine, cardName, loadToChange, parseKey, readThreadLog, refuseLocalPaths, refuseQuestionIds, refuseUnborn, threadFile } from './cards.mjs';
import { editRecord } from './edit-item.mjs';
import { runNotesDir } from './run-notes.mjs';
import { builderFile, readRecord } from './runs.mjs';
import { sureRead } from '../shared/sure-read.mjs';

// `visual add <file/id> --file <html> --title <t>` (or artifact add, its old name): a page that draws its answer, which
// readsCheck (render-check.mjs checkVisualReads) refuses unless it reads to its end, copied to the site's
// public/visuals/<card id>/<slug of title>.html, a new name each time, and a visual line in the card's thread linking it.
// An agent the board launched adds only to the task it works on; the orchestrator adds to any.
// replaces: the link of the page this one is a new version of, which its line stores; an add with none by a reader whose
// report is a page is a version of its run's newest page.
// [A revised visual keeps its earlier versions](../docs/adr/2026-12-24-2055-a-revised-visual-keeps-its-earlier-versions.md)
// → {lines: [the page's site-relative link]}
/** @param {string} site @param {string} key @param {{file?: string, title?: string, replaces?: string}} page @param {(site: string, page: string) => Promise<void>} [readsCheck] */
export async function addVisual(site, key, { file, title, replaces }, readsCheck = async () => {}) {
  needSite(site);
  const { run } = actorNow();
  if (run && run.key !== key) fail(`visual add takes the task you work on, ${run.key}, not ${key}`);
  const name = text(title, '--title');
  const earlier = await earlierVersion(site, key, replaces);
  if (typeof file !== 'string' || !file.endsWith('.html')) fail("--file takes an .html page, which draws its answer; a written answer goes in the task's thread as a message: thread for the orchestrator's; a reader's or a skill's goes in its report, report post");
  const html = await fs.readFile(path.resolve(file), 'utf8').catch(() => fail(`--file ${file} can't be read`));
  if (!html.trim()) fail(`--file ${file} is empty`);
  await readsCheck(site, path.resolve(file));
  await loadToChange(site, key);
  const { id } = parseKey(key);
  const dir = path.join(site, 'public', 'visuals', id);
  await fs.mkdir(dir, { recursive: true });
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60).replace(/^-+|-+$/g, '') || 'visual';
  let page = `${slug}.html`;
  for (let n = 2; existsSync(path.join(dir, page)); n++) page = `${slug}-${n}.html`;
  await fs.writeFile(path.join(dir, page), html, { flag: 'wx' });
  const link = `visuals/${id}/${page}`;
  await appendThreadLine(site, key, { ts: new Date().toISOString(), who: 'claude', kind: VISUAL, text: text(name, '--name'), link: pageUrl(link, '--link'), ...(earlier ? { replaces: earlier } : {}) });
  return { lines: [link] };
}

const visualLines = (site, key) => sureRead("which visuals the task has isn't known", async () => (await readThreadLog(threadFile(site, key))).filter((m) => m.kind === VISUAL));
// The links of the visuals on card key's thread, oldest first.
export const visualLinks = async (site, key) => (await visualLines(site, key)).map((m) => m.link);
// The link of the page an add replaces, undefined for a visual of its own.
async function earlierVersion(site, key, replaces) {
  const visuals = await visualLines(site, key);
  if (replaces !== undefined) {
    if (visuals.some((m) => m.link === replaces)) return replaces;
    fail(`--replaces names ${replaces}, which is no visual on ${key}; its visuals: ${visuals.map((m) => m.link).join(', ') || 'none'}`);
  }
  const { record, run } = await ownRun(site, key);
  if (record?.brief?.brief?.report !== 'page') return undefined;
  return visuals.findLast((m) => m.actor?.run?.key === run.key && m.actor.run.agent === run.agent)?.link;
}

// docs/adr/2026-12-21-0227-a-visual-is-an-html-page-and-a-written-answer-is-a-thread-message.md
// `answer post <file/id> --text|--file`: words, the markdown answer of a run of a kind the reader replaced, still open
// when its board updated, on its own card (agent-kinds.mjs PAST_READERS), as one thread message under that agent's name,
// whole at any length (the page clamps a long one under Show more), with refs, its --ref values.
export async function postAnswer(site, key, { words, refs }) {
  needSite(site);
  const { run, record } = await ownRun(site, key);
  if (!PAST_READERS.includes(record?.kind)) fail('answer post is for a run from before readers posted reports; the orchestrator writes with thread, and a reader or a skill posts its report with report post');
  const answer = text(words, 'the answer in --text or --file');
  refuseLocalPaths([answer], key);
  await refuseQuestionIds(site, [answer]);
  await refuseUnborn(site, answer);
  await appendThreadLine(site, key, { ts: new Date().toISOString(), who: run.label, kind: ANSWER, text: answer, ...(refs.length ? { refs } : {}) });
  return { lines: [`${await cardName(site, key)}: the answer is in its thread`] };
}

// docs/adr/2026-12-23-0100-research-and-review-are-one-reader-agent.md
// `report post <file/id> --file <report.md>`: words, the markdown report of the agent that runs the command on its own
// card, a reader's or that of a grill or prototype with something to say and nothing to ask, kept with its run (run-read.mjs readRun) and named by its record (report), with one line in the card's thread
// that opens it, drawn as the report itself where that fits a message (ui-threads.js reportLine). One running the owner's skill posts
// under the skill's /name. Posted again, it replaces the report under that line.
export async function postReport(site, key, words) {
  needSite(site);
  const { file, record } = await ownRun(site, key);
  if (!BRIEF_KINDS.includes(record?.kind)) fail("report post is an agent's own report on the task it was briefed for; the orchestrator writes with thread");
  if (!words.trim()) fail('the report in --file is empty');
  refuseLocalPaths([words], key);
  const name = `${key.replace('/', '__')}-${Date.parse(record.started)}.report.md`;
  await fs.mkdir(runNotesDir(site), { recursive: true });
  await fs.writeFile(path.join(runNotesDir(site), name), words);
  if (!record.report) {
    await editRecord(file, (r) => { r.report = name; });
    const skill = record.brief?.skill;
    await appendThreadLine(site, key, { ts: new Date().toISOString(), who: skill ? `/${skill}` : rowOf(record).title, kind: REPORT, run: record.started, text: `${agentName({ ...record, skill })}'s report`, link: `notes.html?run=${encodeURIComponent(record.started)}&report=1` });
  }
  return { lines: [`${await cardName(site, key)}: the report is linked in its thread`] };
}

// The run on card key that runs this command, {file, record, run}, or {} for anyone else.
async function ownRun(site, key) {
  const { run } = actorNow();
  if (run?.key !== key) return {};
  const file = await builderFile(site, key, undefined, run.agent);
  return { file, record: await readRecord(file), run };
}
