// docs/adr/2026-12-05-0243-an-artifact-is-checked-to-scroll-and-publishes-as-a-claude-artifact.md
// Publish on an artifact page in the reader (app-reader.js) puts the placed page up as a private Claude artifact with
// no orchestrator turn: the board runs claude -p itself with only the claude-artifacts publish tools, on the page's
// file, and writes the artifact's link to the card's thread. A republish of the same page updates the same artifact.
// Nothing leaves the Mac until the owner taps Publish.
// data/artifacts.json {pages: {<page link>: {slug, url, at}}}: the artifact each published page became.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { claudeBin, inherited } from '../hub/sessions.mjs';
import { VISUAL } from './domain.mjs';
import { fail, needSite, VISUAL_PAGE } from './checks.mjs';
import { appendStatus, parseKey, readThreadLog, threadFile } from './cards.mjs';
import { editJSON, readJSON } from './files.mjs';

const recordsFile = (site) => path.join(site, 'data', 'artifacts.json');
// The pages publishing now, by file, for this server's life.
const publishing = new Set();
// How long the run may take before it is stopped and the publish reads failed.
const RUN_MS = 5 * 60_000;
const TOOLS = ['Read', 'mcp__claude-artifacts__publish_files', 'mcp__claude-artifacts__get_artifact', 'mcp__claude-artifacts__list_files'];

// The prompt for the run that publishes file as title, a new artifact, or with slug that artifact's next version.
export function publishPrompt({ file, title, slug }) {
  return [
    `Publish the HTML page at ${file} as a Claude artifact with the claude-artifacts publish_files tool. Read the whole file first. Change no file and publish nothing else.`,
    slug
      ? `It republishes the artifact ${slug}: read its live version with get_artifact, then call publish_files with slug "${slug}", that base_version, mode "replace" and files [{"as": "index.html", "path": "${file}"}].`
      : `It is a new artifact, private to the owner: call publish_files with title ${JSON.stringify(title)}, icon "page" and files [{"as": "index.html", "path": "${file}"}].`,
    'End with one line of JSON and nothing after it: {"slug": "<the artifact\'s slug>", "url": "<its link>"}, or {"error": "<why it was not published>"} when it could not be.',
  ].join('\n');
}

// The JSON line that ends the run's result. → {slug, url}, or throws with the run's reason.
export function publishResult(output) {
  let answer;
  try { answer = JSON.parse(output); } catch { throw new Error(`claude -p printed no result: ${String(output).trim().split('\n').pop() || 'nothing'}`); }
  const last = String(answer.result || '').trim().split('\n').pop();
  let said;
  try { said = JSON.parse(last); } catch { throw new Error(last || 'the run ended with no answer'); }
  if (said.error) throw new Error(said.error);
  if (typeof said.slug !== 'string' || !/^https:\/\/\S+$/.test(said.url || '')) throw new Error(`the run answered no artifact link: ${last}`);
  return { slug: said.slug, url: said.url };
}

// claude -p in the page's folder, allowed only Read and the artifacts tools. → {slug, url}
function runClaude({ file, title, slug }) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !inherited(k)));
  const child = spawn(claudeBin(), ['-p', publishPrompt({ file, title, slug }), '--model', 'sonnet', '--output-format', 'json', '--allowedTools', TOOLS.join(',')],
    { cwd: path.dirname(file), env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err += d; });
  const timer = setTimeout(() => child.kill('SIGTERM'), RUN_MS);
  return new Promise((resolve, reject) => {
    child.once('error', (e) => { clearTimeout(timer); reject(e); });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      if (signal) return reject(new Error(`the run took over ${RUN_MS / 60_000} minutes and was stopped`));
      try { resolve(publishResult(out)); } catch (e) { reject(code ? new Error(`${e.message}${err.trim() ? `; ${err.trim().split('\n').pop()}` : ''}`) : e); }
    });
  });
}

// Starts publishing the artifact page at link (visuals/<card id>/<name>.html) on card key, refusing one that isn't the
// card's placed artifact or is publishing already. → {done}, a promise that settles once the thread has its line: the
// link, or a red line with the reason it failed. run(job) publishes, the claude -p run unless a test passes its own.
export async function publishArtifact(site, key, link, { run = runClaude } = {}) {
  needSite(site);
  if (!VISUAL_PAGE.test(String(link))) fail(`${link} is not an artifact page (visuals/<card>/<name>.html)`);
  if (link.split('/')[1] !== parseKey(key).id) fail(`${link} is not ${key}'s artifact`);
  const file = path.join(site, 'public', link);
  if (!fs.existsSync(file)) fail(`no artifact at ${link}`);
  if (publishing.has(file)) fail(`${link} is already publishing`);
  const title = [...(await readThreadLog(threadFile(site, key)))].reverse().find((m) => m.kind === VISUAL && m.link === link)?.text || path.basename(link, '.html');
  const before = (await readJSON(recordsFile(site), { pages: {} })).pages?.[link];
  publishing.add(file);
  await appendStatus(site, key, 'artifact-publishing', { title });
  const done = (async () => {
    try {
      const { slug, url } = await run({ file, title, slug: before?.slug });
      await editJSON(recordsFile(site), (records) => { records.pages = { ...records.pages, [link]: { slug, url, at: new Date().toISOString() } }; });
      await appendStatus(site, key, 'artifact-published', { title, again: Boolean(before) }, { link: url });
    } catch (e) {
      await appendStatus(site, key, 'artifact-publish-failed', { why: e.message });
    } finally {
      publishing.delete(file);
    }
  })();
  return { done };
}
