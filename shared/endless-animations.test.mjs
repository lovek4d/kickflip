// Every endless animation says how it starts and ends: WebKit fills a keyframe left out with what the element shows as
// it comes back on screen, so a pulse can stick faint
// (docs/adr/2026-12-30-1714-an-endless-animation-states-its-start-and-end.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

const sources = execFileSync('git', ['ls-files', '-z', '--', '*.css', '*.js', '*.mjs', '*.cjs', '*.html'], { cwd: ROOT, encoding: 'utf8' })
  .split('\0')
  .filter((f) => f && !f.startsWith('docs/') && !/\.test\.[cm]?js$/.test(f))
  .filter((f) => fs.existsSync(path.join(ROOT, f)));

const STOP = { from: '0%', to: '100%' };
const ENDS = ['0%', '100%'];

/** Each @keyframes of a text: its name and, for each block in it, the stops it is at and the properties it states. */
const keyframesIn = (text) => [...text.matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)].map(([, name, body]) => ({
  name,
  blocks: [...body.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, at, css]) => ({
    stops: at.split(',').map((s) => STOP[s.trim()] ?? s.trim()),
    props: css.split(';').map((d) => d.split(':')[0].trim()).filter((p) => p && p !== 'animation-timing-function'),
  })),
}));

/** Each "property at stop" a @keyframes leaves to the browser. */
function leftOut({ blocks }) {
  const props = [...new Set(blocks.flatMap((b) => b.props))];
  return props.flatMap((p) => ENDS.filter((end) => !blocks.some((b) => b.stops.includes(end) && b.props.includes(p))).map((end) => `${p} at ${end}`));
}

/** What is wrong with the endless animations of files, each [name, text], whose @keyframes are one set. */
function faults(files) {
  const texts = files.map(([file, text]) => [file, /\.(css|html)$/.test(file) ? text.replace(/\/\*[\s\S]*?\*\//g, '') : text]);
  const defined = texts.flatMap(([file, text]) => keyframesIn(text).map((k) => ({ file, ...k })));
  return texts.flatMap(([file, text]) => [
    ...[...text.matchAll(/\banimation-iteration-count\s*:[^;{}"'`]*\binfinite\b/g)].map((m) => `${file}: ${m[0]}: write it in the animation shorthand, which this check reads`),
    ...[...text.matchAll(/\banimation\s*:([^;{}"'`]*\binfinite\b[^;{}"'`]*)/g)]
      .flatMap((m) => m[1].split(/,(?![^(]*\))/))
      .filter((one) => /\binfinite\b/.test(one))
      .flatMap((one) => {
        const words = one.trim().split(/\s+/);
        const named = defined.filter((k) => words.includes(k.name));
        if (!named.length) return [`${file}: animation: ${one.trim()}: names no @keyframes this check reads`];
        return named.flatMap((k) => leftOut(k).map((what) => `${k.file}: @keyframes ${k.name} leaves out ${what}`));
      }),
  ]).filter((fault, i, all) => all.indexOf(fault) === i);
}

test('every endless animation states its start and its end', () => {
  assert.deepEqual(faults(sources.map((f) => [f, read(f)])), [],
    'state every property the keyframes move at 0% and at 100% too, as "0%, 100% { opacity: 1; } 50% { opacity: .35; }": the element\'s own value at rest');
});

test('the check refuses a start or an end left out, and reads what it cannot check as a fault', () => {
  const spin = '.a { animation: k 1s linear infinite; }';
  /** @type {[string, number][]} each stylesheet and how many faults it has */
  const refused = [
    [`@keyframes k { 50% { opacity: .35; } } ${spin}`, 2],
    [`@keyframes k { to { transform: rotate(360deg); } } ${spin}`, 1],
    [`@keyframes k { 0% { opacity: 1; } 50% { opacity: .35; } } ${spin}`, 1],
    [`@keyframes k { 0%, 100% { opacity: 1; } 50% { opacity: .35; scale: 2; } } ${spin}`, 2],
    ['@keyframes a { from, to { scale: 1; } } @keyframes k { 50% { scale: 2; } } .a { animation: a 1s infinite, k 1s steps(2, end) infinite; }', 2],
    [`@keyframes k { from, to { opacity: 1; } } @keyframes k { 50% { opacity: .35; } } ${spin}`, 2],
    [spin, 1],
    ['.a { animation-name: k; animation-iteration-count: infinite; }', 1],
  ];
  for (const [css, count] of refused) assert.equal(faults([['x.css', css]]).length, count, css);
});

test('the check takes both ends however they are written, and leaves an animation that ends alone', () => {
  for (const css of [
    '@keyframes k { 0%, 100% { opacity: 1; } 50% { opacity: .35; } } .a { animation: k 1s ease-in-out infinite; }',
    '@keyframes k { from { transform: rotate(0deg); } to { transform: rotate(360deg); } } .a { animation: k 1s linear infinite; }',
    '@keyframes k { 0% { scale: 1; } 10% { scale: 1.1; } 33.333%, 100% { scale: 1; } } .a { animation: k 3s ease-out infinite; }',
    '@keyframes k { to { transform: scaleX(0); } } .a { animation: k linear forwards; }',
  ]) assert.deepEqual(faults([['x.css', css]]), [], css);
});
