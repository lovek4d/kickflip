// The mattpocock/skills kickflip installs with the skills CLI and never pins: grills and prototypes follow two, and the
// rest are there to be typed as a skill in a task
// (docs/adr/2026-12-23-0143-a-review-is-a-skill-you-run-in-a-task.md).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SKILLS_SOURCE = 'mattpocock/skills';
export const MATTPOCOCK_SKILLS =['improve-codebase-architecture', 'codebase-design', 'grilling', 'prototype'];

const skillFile = (name, home = os.homedir()) => path.join(home, '.claude', 'skills', name, 'SKILL.md');
export const missingSkills = (home = os.homedir()) => MATTPOCOCK_SKILLS.filter((name) => !fs.existsSync(skillFile(name, home)));

export const addArgv = (names) => ['--yes', 'skills', 'add', SKILLS_SOURCE, '-g', '-y', '-a', 'claude-code', '--skill', ...names];
export const addCommand = (names) => `npx skills add ${SKILLS_SOURCE} -g -y -a claude-code --skill ${names.join(' ')}`;
export const updateCommand = (names) => `npx skills update ${names.join(' ')} -g -y`;

// What the skills CLI recorded for each installed skill from SKILLS_SOURCE: {name: folder path in the repo,
// folder hash}. The hash is the folder's git tree sha, so it compares with the repo's tree.
function lockedSkills(home) {
  let lock;
  try { lock = JSON.parse(fs.readFileSync(path.join(home, '.agents', '.skill-lock.json'), 'utf8')); } catch { return {}; }
  return Object.fromEntries(MATTPOCOCK_SKILLS.flatMap((name) => {
    const entry = lock?.skills?.[name];
    return entry?.source === SKILLS_SOURCE && entry.skillPath && entry.skillFolderHash ? [[name, { folder: path.posix.dirname(entry.skillPath), hash: entry.skillFolderHash }]] : [];
  }));
}

// → {missing, stale, checked}: the skills not installed, the installed ones whose folder differs from the
// source's default branch, and whether that comparison ran. run(command, argv) → {status, stdout} reads the source's
// tree through gh.
export function skillsState({ home = os.homedir(), run, gh = true } = {}) {
  const missing = missingSkills(home);
  const locked = lockedSkills(home);
  const installed = MATTPOCOCK_SKILLS.filter((name) => !missing.includes(name) && locked[name]);
  if (!gh || !installed.length) return { missing, stale: [], checked: false };
  const tree = run('gh', ['api', `repos/${SKILLS_SOURCE}/git/trees/HEAD?recursive=1`, '--jq', '.tree[] | select(.type == "tree") | .path + " " + .sha']);
  if (tree.status !== 0) return { missing, stale: [], checked: false };
  const shas = new Map(tree.stdout.split('\n').filter(Boolean).map((line) => line.split(' ')));
  return { missing, stale: installed.filter((name) => shas.has(locked[name].folder) && shas.get(locked[name].folder) !== locked[name].hash), checked: true };
}
