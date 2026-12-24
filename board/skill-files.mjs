// [Typing / and a letter lists the skills, best match next to the box](../docs/adr/2026-12-24-0150-typing-a-slash-and-a-letter-lists-the-skills.md)
// What each Claude Code skill says it does, for the page to show beside its name: the description at the head of the
// skill's own SKILL.md, read at every ask, so an edited one shows.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

// The plugin Claude Code names the skills synced from claude.ai under, which it keeps in the owner's skills folder.
const SYNCED = 'anthropic-skills';

// The description in a SKILL.md's frontmatter as one paragraph, or undefined for none: a plain or quoted YAML value, or
// a block (> or |), over as many lines as it takes.
function descriptionOf(text) {
  const lines = /^---\r?\n([^]*?)\r?\n---/.exec(text)?.[1].split(/\r?\n/) ?? [];
  const at = lines.findIndex((l) => l.startsWith('description:'));
  if (at < 0) return undefined;
  const next = lines.findIndex((l, i) => i > at && /^\S/.test(l));
  const first = lines[at].slice('description:'.length).trim();
  const rest = lines.slice(at + 1, next < 0 ? undefined : next).map((l) => l.trim());
  const words = [/^[>|][-+\d]*$/.test(first) ? '' : first, ...rest].filter(Boolean).join(' ');
  if (/^'.*'$/.test(words)) return words.slice(1, -1).replaceAll("''", "'");
  if (!/^".*"$/.test(words)) return words || undefined;
  try { return JSON.parse(words); } catch { return words.slice(1, -1); }
}

// The folders plugin's install can be in: the one its owner installed for repo, then the one for every folder.
function installsOf(plugins, plugin, repo) {
  const entries = Object.entries(plugins).filter(([id]) => id.split('@')[0] === plugin).flatMap(([, installs]) => installs);
  return [...entries.filter((e) => repo && e.projectPath === repo), ...entries.filter((e) => !e.projectPath)].map((e) => e.installPath);
}

// names' descriptions, {name: words}, leaving out a skill with none: one built into Claude Code, which has no file, and one whose file
// is missing or can't be read. repo is the folder the board's runs load a project's skills from, null for none. As
// Claude Code does, the owner's own skill comes before the repo's of the same name.
export async function describeSkills(names, { repo, home = os.homedir() }) {
  const own = path.join(home, '.claude', 'skills');
  const plugins = await fs.readFile(path.join(home, '.claude', 'plugins', 'installed_plugins.json'), 'utf8').then((text) => JSON.parse(text).plugins ?? {}).catch(() => ({}));
  const synced = (await fs.readdir(path.join(own, 'synced')).catch(() => [])).map((bucket) => path.join(own, 'synced', bucket));
  const foldersOf = (name) => {
    const [plugin, skill] = name.split(':');
    if (!skill) return [own, ...(repo ? [path.join(repo, '.claude', 'skills')] : [])].map((dir) => path.join(dir, name));
    return [...(plugin === SYNCED ? synced : []), ...installsOf(plugins, plugin, repo).map((dir) => path.join(dir, 'skills'))].map((dir) => path.join(dir, skill));
  };
  const describe = async (name) => {
    for (const dir of foldersOf(name)) {
      const text = await fs.readFile(path.join(dir, 'SKILL.md'), 'utf8').catch(() => null);
      if (text !== null) return descriptionOf(text);
    }
    return undefined;
  };
  const found = await Promise.all(names.map(async (name) => [name, await describe(name)]));
  return Object.fromEntries(found.filter(([, words]) => words));
}
