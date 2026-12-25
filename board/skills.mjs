// docs/adr/2026-12-22-0015-a-slash-name-runs-a-claude-code-skill-beside-the-work.md
// The Claude Code skills the owner can run with /name on this board, and the orchestrator's brief can name for a reader:
// the list, kept per board from what each Claude run loaded, and the run a task owes once the owner sends one, which the launch passes start beside the task's work
// (briefs-due.mjs, planner-runs.mjs startBeside).
import path from 'node:path';
import { spawn } from 'node:child_process';
import { claudeBin } from '../hub/sessions.mjs';
import { claudeEnv } from '../hub/claude-login.mjs';
import { skillsOf } from '../shared/run-log.mjs';
import { READER } from './agent-kinds.mjs';
import { fail } from './checks.mjs';
import { readJSON, replaceJSON } from './files.mjs';
import { restoreBrief } from './questions.mjs';
import { describeSkills } from './skill-files.mjs';
import { builderRepo } from './worktree.mjs';

const skillsFile = (site) => path.join(site, 'data', 'skills.json');
// kickflip's own skill and its hooks plugin's run a board, not a task on one.
const OURS = /^kickflip\b/;

// → the board's skill names, or null while no run has listed any.
export const readSkills = async (site) => (await readJSON(skillsFile(site), null))?.skills ?? null;

// Keeps names, a run's own list, as the board's, writing only a change.
export async function noteSkills(site, names) {
  const skills = names.filter((n) => !OURS.test(n));
  if (JSON.stringify(skills) !== JSON.stringify(await readSkills(site))) await replaceJSON(skillsFile(site), { skills });
  return skills;
}

// How long the short run may take to list its skills, which it does before it calls the model.
const PROBE_MS = 30_000;
// One short run in cwd, stopped at its init event, so it costs no model call. → the names it loaded; rejects when it
// ends or times out without listing them.
export function probeSkills(cwd, { bin = claudeBin(), timeout = PROBE_MS } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ['-p', 'List nothing.', '--model', 'haiku', '--output-format', 'stream-json', '--verbose', '--no-session-persistence'],
      { cwd, env: claudeEnv(), stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    const end = (settle, value) => { clearTimeout(cap); child.kill(); settle(value); };
    const none = (why) => end(reject, new Error(`Couldn’t list Claude Code’s skills: ${why}`));
    const cap = setTimeout(() => none(`it took over ${timeout / 1000} seconds`), timeout);
    child.stdout.on('data', (chunk) => {
      out += chunk;
      const names = skillsOf(out);
      if (names) end(resolve, names);
    });
    child.once('error', (e) => none(e.message));
    child.once('close', () => none('the run ended first'));
  });
}

// The board's skills, from probe() when it has none yet; reads that come together share the one run.
const probing = new Map();
export async function listSkills(site, { probe }) {
  const kept = await readSkills(site);
  if (kept) return kept;
  if (!probing.has(site)) probing.set(site, probe().then((names) => noteSkills(site, names)).finally(() => probing.delete(site)));
  return probing.get(site);
}

// listSkills, probed in the board's repo.
export const boardSkills = (site) => listSkills(site, { probe: () => probeSkills(builderRepo(site).lands.dir) });

// What the page's skill menu lists: boardSkills with each one's description (skill-files.mjs), {skills, descriptions}. A
// board with no folder recorded still has its owner's and the plugins'.
export async function describedSkills(site) {
  const skills = await boardSkills(site);
  let repo = null;
  try { repo = builderRepo(site).lands.dir; } catch { /* no folder, so no project skills */ }
  return { skills, descriptions: await describeSkills(skills, { repo }) };
}

// What a reader runs with, from its brief's flags (item brief --model, --format page for a report that is a page, which
// runs on Sonnet unless --model says Opus, and --skills a,b, each one of the board's).
// → {model?, report?: 'page', skills?: names}, none for any other kind of agent, whose brief takes none of them.
export async function readerRuns(site, kind, { model: named, format, skills }) {
  if (kind !== READER && (named ?? format ?? skills) !== undefined) fail(`--model, --format and --skills go with --kind ${READER}`);
  if (![undefined, 'sonnet', 'opus'].includes(named)) fail('--model takes sonnet or opus');
  if (![undefined, 'markdown', 'page'].includes(format)) fail('--format takes markdown or page');
  const page = format === 'page';
  const model = named ?? (page ? 'sonnet' : undefined);
  const names = (skills ?? '').split(',').map((n) => n.trim()).filter(Boolean);
  if (names.length) {
    const kept = await boardSkills(site).catch((e) => fail(e.message));
    const missing = names.filter((n) => !kept.includes(n));
    if (missing.length) fail(`no skill ${missing.join(', ')} on this board, which has ${kept.join(', ')}`);
  }
  return { ...(model && { model }), ...(page && { report: 'page' }), ...(names.length && { skills: names }) };
}

export async function refuseSkill(site, name) {
  if (!(await readSkills(site))?.includes(name)) fail(`/${name} not found, message not sent`);
}

// The briefs entry of a skill's run, a reader naming the skill, due at once: the owner's own words are its brief.
export const skillEntry = ({ skill, text, files }, at = new Date().toISOString()) => ({ kind: READER, at, skill, ask: { text, files }, brief: { at } });

// The card at key owes the run the owner's skill-run asked for ({skill, text?, files?}).
export const oweSkill = (site, key, ask) => restoreBrief(site, key, skillEntry(ask));
