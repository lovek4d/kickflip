// What an agent posts to a card's thread from a file: a visual agent's page (visual add), a research or reviewer agent's
// written answer (answer post) and a reviewer's findings (reviewer post). None starts or closes a run, so none lives in
// runs.mjs.
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { actorNow } from './actor.mjs';
import { ANSWER, ANSWERS, REVIEWER, VISUAL } from './agent-kinds.mjs';
import { fail, needSite, pageUrl, text } from './checks.mjs';
import { appendThreadLine, cardName, loadItem, parseKey, refuseLocalPaths, refuseQuestionIds, refuseUnborn, threadFile } from './cards.mjs';
import { builderFile, builderFiles, readRecord } from './runs.mjs';

// `visual add <file/id> --file <html> --title <t>` (or artifact add, its old name): a page that draws its answer, which
// readsCheck (render-check.mjs checkVisualReads) refuses unless it reads to its end, copied to the site's
// public/visuals/<card id>/<slug of title>.html, a new name each time, and a visual line in the card's thread linking it.
// → {lines: [the page's site-relative link]}
/** @param {(site: string, page: string) => Promise<void>} [readsCheck] */
export async function addVisual(site, key, { file, title }, readsCheck = async () => {}) {
  needSite(site);
  const name = text(title, '--title');
  if (typeof file !== 'string' || !file.endsWith('.html')) fail("--file takes an .html page, which draws its answer; a written answer goes in the task's thread as a message: answer post for a research or reviewer agent's, thread for the orchestrator's");
  const html = await fs.readFile(path.resolve(file), 'utf8').catch(() => fail(`--file ${file} can't be read`));
  if (!html.trim()) fail(`--file ${file} is empty`);
  await readsCheck(site, path.resolve(file));
  await loadItem(site, key);
  const { id } = parseKey(key);
  const dir = path.join(site, 'public', 'visuals', id);
  await fs.mkdir(dir, { recursive: true });
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60).replace(/^-+|-+$/g, '') || 'visual';
  let page = `${slug}.html`;
  for (let n = 2; existsSync(path.join(dir, page)); n++) page = `${slug}-${n}.html`;
  await fs.writeFile(path.join(dir, page), html, { flag: 'wx' });
  const link = `visuals/${id}/${page}`;
  await appendThreadLine(threadFile(site, key), { ts: new Date().toISOString(), who: 'claude', kind: VISUAL, text: text(name, '--name'), link: pageUrl(link, '--link') });
  return { lines: [link] };
}

// docs/adr/2026-12-21-0227-a-visual-is-an-html-page-and-a-written-answer-is-a-thread-message.md
// `answer post <file/id> --text|--file`: words, the markdown answer of the research, reviewer or skill agent running the
// command on its own card, as one thread message under that agent's name, whole at any length (the page clamps a long one
// under Show more), with refs, its --ref values.
export async function postAnswer(site, key, { words, refs }) {
  needSite(site);
  const { run } = actorNow();
  const record = run?.key === key ? await readRecord(await builderFile(site, key, undefined, run.agent)) : null;
  if (!ANSWERS.includes(record?.kind)) fail("answer post is a research, reviewer or skill agent's own answer on the task it runs on; the orchestrator writes with thread");
  const answer = text(words, 'the answer in --text or --file');
  refuseLocalPaths([answer], key);
  await refuseQuestionIds(site, [answer]);
  await refuseUnborn(site, answer);
  await appendThreadLine(threadFile(site, key), { ts: new Date().toISOString(), who: run.label, kind: ANSWER, text: answer, ...(refs.length ? { refs } : {}) });
  return { lines: [`${await cardName(site, key)}: the answer is in its thread`] };
}

// docs/adr/2026-11-16-2300-review-in-a-thread-launches-a-reviewer.md
// `reviewer post <file/id> --file <findings.json>`: the reviewer's findings, a JSON list of {severity: high|medium|low,
// at?: "<file>:<line>", text}, as one Reviewer message in the card's thread, most severe first (a stable sort, so the
// reviewer's order holds within a severity), headed by how many and what it reviewed, its newest reviewer record's target.
const SEVERITIES = ['high', 'medium', 'low'];
function finding(f, n) {
  const name = `finding ${n + 1}`;
  if (!f || typeof f !== 'object' || !SEVERITIES.includes(f.severity)) fail(`${name} needs severity high, medium or low`);
  return { severity: f.severity, ...(f.at === undefined ? {} : { at: text(f.at, `${name}'s at`) }), text: text(f.text, `${name}'s text`) };
}
export async function postFindings(site, key, { file }) {
  needSite(site);
  if (typeof file !== 'string') fail('reviewer post needs --file <findings.json>');
  const raw = await fs.readFile(path.resolve(file), 'utf8').catch(() => fail(`--file ${file} can't be read`));
  let list;
  try { list = JSON.parse(raw); } catch (e) { fail(`--file ${file} isn't JSON: ${e.message}`); }
  if (!Array.isArray(list)) fail(`--file ${file} holds a JSON list of findings: [{"severity": "high", "at": "<file>:<line>", "text": "<one sentence>"}]`);
  const findings = list.map(finding).map((f, i) => [f, i]).sort(([a, i], [b, j]) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || i - j).map(([f]) => f);
  const { source } = await loadItem(site, key);
  const records = await Promise.all((await builderFiles(source.dir, parseKey(key).id)).map((f) => readRecord(f)));
  const target = records.filter((r) => r?.kind === REVIEWER && r.started).sort((a, b) => String(a.started).localeCompare(String(b.started))).at(-1)?.target || 'plan';
  const n = findings.length;
  const words = n ? `${n} finding${n === 1 ? '' : 's'} on the ${target}${n > 1 ? ', most severe first' : ''}` : `No findings on the ${target}`;
  await appendThreadLine(threadFile(site, key), { ts: new Date().toISOString(), who: REVIEWER, kind: REVIEWER, text: words, findings });
  return { lines: [`${await cardName(site, key)}: ${words}, posted in its thread`] };
}
