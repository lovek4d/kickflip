// [A prototype has options, versions and rounds](../docs/adr/2026-12-25-0540-a-prototype-has-options-versions-and-rounds.md)
// The recorded prototypes of a board from before a design to choose from was called an option (migrations.mjs
// MIGRATIONS): their records, and what their files call on the board by its old name.
import fs from 'node:fs/promises';
import path from 'node:path';
import { editJSON } from './files.mjs';

// What a prototype's file says of the board, old → new. A prototype's own names, whatever they are, stay.
const CALLS = [
  [/(PrototypeSwitcher\.mount\(\{ )takes:/g, '$1prototypeOptions:'],
  [/(PrototypeSwitcher\.pillHtml\(\{ )takes: ([^,]+), take,/g, '$1prototypeOptions: $2, prototypeOption: take,'],
];
const PILL_KEY = [/\bps\.dataset\.take\b/g, 'ps.dataset.option'];
const BOX_RULE = [/\.view-questions \.take\b/g, '.view-questions .drawn-option'];
const BOX_TAP = [/closest\('\.take'\)/g, "closest('.drawn-option')"];

// Each record's `takes` becomes `options`, and each prototype file that draws the board's own pill or question boxes
// calls them by their present names. → a line for the records and one per file changed
/** @param {string} site */
export async function takesToOptions(site) {
  const records = await editJSON(path.join(site, 'data', 'prototypes.json'), (stored) => {
    const old = (stored.prototypes ?? []).filter((p) => p.takes);
    for (const p of old) { p.options = p.takes; delete p.takes; }
    return old.length;
  }, { told: false, strict: true });
  return [...(records ? [`prototypes.json: ${records} prototype${records === 1 ? '' : 's'} now list options`] : []), ...await renameCalls(path.join(site, 'public', 'prototypes'))];
}

async function renameCalls(root) {
  const topics = await fs.readdir(root, { withFileTypes: true }).catch((e) => { if (e.code === 'ENOENT') return []; throw e; });
  const lines = [];
  for (const topic of topics.filter((d) => d.isDirectory())) {
    const dir = path.join(root, topic.name);
    const names = (await fs.readdir(dir)).filter((n) => n.endsWith('.js'));
    const files = await Promise.all(names.map(async (name) => ({ name, text: await fs.readFile(path.join(dir, name), 'utf8') })));
    const drawsPill = files.some((f) => /PrototypeSwitcher\.pillHtml\(\{ (takes|prototypeOptions):/.test(f.text));
    const drawsBoxes = files.some((f) => /\.view-questions \.(take|drawn-option)\b/.test(f.text));
    const renames = [...CALLS, ...(drawsPill ? [PILL_KEY] : []), ...(drawsBoxes ? [BOX_RULE, BOX_TAP] : [])];
    for (const { name, text } of files) {
      const next = renames.reduce((t, [old, now]) => t.replace(old, /** @type {string} */ (now)), text);
      if (next === text) continue;
      await fs.writeFile(path.join(dir, name), next);
      lines.push(`prototypes/${topic.name}/${name}: calls the board by its present names`);
    }
  }
  return lines;
}
