// Every rounded corner is a named step of shared/colors.css
// (docs/adr/2026-12-26-0920-every-corner-takes-a-named-radius-step.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const HOME = 'shared/colors.css';
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

const sources = execFileSync('git', ['ls-files', '-z', '--', '*.css', '*.js', '*.mjs', '*.cjs', '*.html'], { cwd: ROOT, encoding: 'utf8' })
  .split('\0')
  .filter((f) => f && !f.startsWith('docs/') && !/\.test\.[cm]?js$/.test(f))
  .filter((f) => fs.existsSync(path.join(ROOT, f)));

const STEPS = [...read(HOME).matchAll(/--radius-([a-z]+):/g)].map((m) => m[1]);
const STEP = `var\\(--radius-(?:${STEPS.join('|')})\\)`;
// A step, a piece set inside a step's corner, or a progress bar or small mark at 1 to 3px.
const CORNER = new RegExp(`^(?:${STEP}|calc\\(${STEP} - \\d+px\\)|0|inherit|[1-3](?:\\.\\d+)?px)$`);
// The scrollbar's thumb takes the browser's own shape.
const EXCEPT = [`${HOME}: ::-webkit-scrollbar-thumb { background: var(--scroll-thumb); border-radius: 4px`];

/** The radius declarations in a file's text that no step names. */
function handWritten(file, text) {
  const found = [];
  for (const m of text.matchAll(/\bborder(?:-(?:top|bottom|start|end)-(?:left|right|start|end))?-radius\s*:\s*([^;}"'`]+)/g)) {
    const corners = m[1].replace(/!important/, '').trim().split(/\s+(?![^(]*\))/);
    if (corners.every((c) => CORNER.test(c))) continue;
    const start = text.lastIndexOf('\n', m.index) + 1;
    const line = `${file}: ${text.slice(start, m.index + m[0].length).trim()}`;
    if (!EXCEPT.includes(line)) found.push(line);
  }
  for (const m of text.matchAll(/\bborder(?:(?:Top|Bottom)(?:Left|Right)|(?:Start|End)(?:Start|End))?Radius\b/g)) found.push(`${file}: ${m[0]} set in script`);
  if (file !== HOME) for (const m of text.matchAll(/--radius-[\w-]+\s*:/g)) found.push(`${file}: ${m[0]} a step defined outside ${HOME}`);
  return found;
}

test('every corner is a named step', () => {
  assert.deepEqual(sources.flatMap((f) => handWritten(f, read(f))), [],
    `write border-radius as a step of ${HOME}: ${STEPS.map((s) => `var(--radius-${s})`).join(', ')}, or calc(var(--radius-l) - 4px) for a piece 4px inside that corner`);
});

test('the check refuses a literal, an unknown step, a step of a file\'s own and a radius set in script', () => {
  for (const css of ['a { border-radius: 8px; }', 'a{border-radius:50%}', 'a { border-top-left-radius: 12px }', 'a { border-radius: var(--radius-l) 9px 0 0; }',
    'a { border-radius: var(--radius-huge); }', ':root { --radius-huge: 40px; }', 'el.style.borderRadius = "4px"']) {
    assert.equal(handWritten('x.css', css).length, 1, css);
  }
  for (const css of ['a { border-radius: var(--radius-m); }', 'a { border-radius: calc(var(--radius-xl) - 1px) calc(var(--radius-xl) - 1px) 0 0; }',
    'a { border-radius: 1.5px; }', 'a { border-radius: inherit; }', 'a { border-radius: var(--radius-none) !important; }']) {
    assert.deepEqual(handWritten('x.css', css), [], css);
  }
});

test('a page with a style of its own that names a step links or inlines the file the steps are in', () => {
  for (const f of sources.filter((name) => name.endsWith('.html') && read(name).includes('var(--radius-'))) {
    // The prototype stage is filled by prototype-page.mjs, which links every sheet app.html lists where it keeps the rule.
    if (f === 'board/public/prototype-stage.html') continue;
    assert.match(read(f), /<link [^>]*href="[^"]*colors\.css"/, f);
  }
});
