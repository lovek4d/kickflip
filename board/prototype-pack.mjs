// [A device keeps the prototypes of active tasks](../docs/adr/2026-12-25-1310-a-device-keeps-the-prototypes-of-active-tasks.md)
// A recorded prototype as a device keeps it, so it opens with nothing loaded: its record and the source of its option files
// and of every file they import. The page opens it (public/ui-prototype.js) in a stage with no address of its own, where
// a relative import has nothing to be relative to, so each import names its file by keptName, which the stage's import
// map maps to the file's source.
import fs from 'node:fs/promises';
import path from 'node:path';
import { realFileUnder } from '../hub/files.mjs';
import { keeper } from './files.mjs';
import { optionFile, pageTopic, readPrototypes } from './prototypes.mjs';

// file is a path under the site's public/prototypes.
const keptName = (file) => `kept:${file}`;
// The specifier of an import or export … from, or of an import() of one string.
const IMPORTED = /(\bfrom\s*|\bimport\s*(?:\(\s*)?)(['"])([^'"\n]+)\2/g;
// What only a page and files served at addresses of their own give an option: an import() whose name the code works out,
// an import by a path from the host's root, the file's or the page's address, and the page's stylesheets and scripts as
// links, which a prototype that builds a page of its own copies. Read in a comment or in text it only means that the
// prototype opens from the host.
const NEEDS_ADDRESS = new RegExp([
  /\bimport\s*\(\s*(?!\s|['"])/, /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)['"]\//, /\bimport\s*\.\s*meta\b/,
  /\blocation\s*(?:\.\s*(?:href|origin|protocol|host|port|pathname|search|hash|assign|replace|reload|toString)\b|[,)}])/, /\bbaseURI\b/, /\bdocument\s*\.\s*(?:URL|scripts)\b/,
  /\bstyleSheets\b/, /\brel\s*=\s*\\?["']?stylesheet\b/,
].map((re) => re.source).join('|'));

// A file as it was last read: {source, imports: the relative specifiers in it, fixed: whether it needs an address}.
const sources = keeper();
const readSource = (file) => sources.read(file, async () => {
  const source = await fs.readFile(file, 'utf8');
  return { source, imports: [...new Set([...source.matchAll(IMPORTED)].map((m) => m[3]))].filter((spec) => /^\.\.?\//.test(spec)), fixed: NEEDS_ADDRESS.test(source) };
});
class NotPacked extends Error {}

// → {title, options: [{key, label, src, file}], files: {<kept name>: source}, design?, scripts? and styles?: the record's}, src
// the kept name of the file that draws the option or null while it isn't written; or null for a prototype that opens only from the host.
export async function packOf(site, proto) {
  const dir = path.join(site, 'public', 'prototypes');
  const files = {};
  // Packs the file at rel, under dir, with what it imports. → whether there is such a file.
  async function pack(rel) {
    const name = keptName(rel);
    if (name in files) return true;
    const real = await realFileUnder(dir, path.join(dir, rel));
    if (!real || !(await fs.stat(real)).isFile()) return false;
    const { source, imports, fixed } = await readSource(real);
    if (fixed) throw new NotPacked(rel);
    files[name] = source;
    const imported = new Map();
    for (const spec of imports) {
      const to = path.posix.join(path.posix.dirname(rel), spec.replace(/[?#].*$/, ''));
      if (await pack(to)) imported.set(spec, keptName(to));
    }
    if (imported.size) files[name] = source.replace(IMPORTED, (whole, before, quote, spec) => (imported.has(spec) ? `${before}${quote}${imported.get(spec)}${quote}` : whole));
    return true;
  }
  try {
    const options = [];
    for (const { key, label } of proto.options) {
      const rel = optionFile(proto, key);
      options.push({ key, label, src: (await pack(rel)) ? keptName(rel) : null, file: `prototypes/${rel}` });
    }
    return { title: proto.title, options, files, ...(proto.design ? { design: proto.design } : {}), ...(proto.scripts ? { scripts: proto.scripts } : {}), ...(proto.styles ? { styles: proto.styles } : {}) };
  } catch (e) {
    // One with a file that went, or can't be read, opens from the host, which says so.
    if (e instanceof NotPacked || e.code) return null;
    throw e;
  }
}

// What each of items brings to the device, the prototype of each of its pages (prototype-rounds.mjs prototypesOf):
// {<task's key>: {<topic>: pack}}, a task with none left out.
export async function cardPrototypesOf(site, items) {
  const recorded = new Map((await readPrototypes(site)).map((p) => [p.topic, p]));
  const out = {};
  await Promise.all(items.map(async (it) => {
    if (!it.prototypes) return;
    const topics = [...new Set(it.prototypes.pages.map((p) => pageTopic(p.url)))].filter((t) => recorded.has(t));
    const packs = (await Promise.all(topics.map(async (t) => [t, await packOf(site, recorded.get(t))]))).filter(([, pack]) => pack);
    if (packs.length) out[it.key] = Object.fromEntries(packs);
  }));
  return out;
}
