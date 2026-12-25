#!/usr/bin/env node
// A PreToolUse hook on Bash that refuses a command that reads the watcher's output ($O, or a .output file holding
// its `waits` or `event` lines) through a filter that can drop `waits` lines: rg/grep -v, head, tail, awk, sed deleting
// or -n, or an rg/grep for anything but waits or events. A dropped waits line is a card left waiting on the
// orchestrator unseen. These pass: `rg '^waits' $O` whole, with `cut` after it, and any filter after an `rg '^event'`
// selection, which only narrows events (docs/adr/2026-11-15-1930-the-watcher-collapses-repeat-waits-and-a-hook-refuses-filtering-them.md;
// which files are the watcher's: docs/adr/2026-12-14-1150-the-filter-hook-knows-the-watchers-output-by-its-lines.md).
// A .output file whose wake told standing words takes no filter at all, since the watcher says them once
// (docs/adr/2026-12-25-0242-the-standing-words-print-once-while-a-context-lasts.md).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The pipelines of a line, each as its stages' words; quoted text stays one word, so a pattern with | is one word.
function pipelines(line) {
  const out = [];
  let stages = [], words = [], word = '', quote = null, started = false;
  const endWord = () => { if (started) words.push(word); word = ''; started = false; };
  const endStage = () => { endWord(); if (words.length) stages.push(words); words = []; };
  const endPipeline = () => { endStage(); if (stages.length) out.push(stages); stages = []; };
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) { if (c === quote) quote = null; else word += c; }
    else if (c === '"' || c === "'") { quote = c; started = true; }
    else if (c === '|' && line[i + 1] !== '|') endStage();
    else if (/\s/.test(c) && c !== '\n') endWord();
    else if (';&|\n()'.includes(c)) endPipeline();
    else { word += c; started = true; }
  }
  endPipeline();
  return out;
}

const READS_O = /\$\{?O\}?(?![\w])/;
const WATCHER_LINE = /^(waits|event) /m;
// The lines a wake that told standing words holds: all of them, or the ones that changed (../../bin/standing-words.mjs).
const TOLD_ONCE = /^(quiet The owner|standing: the other )/m;
const FILTERS = ['rg', 'grep', 'egrep', 'head', 'tail', 'awk', 'sed', 'cut'];

// The text of the .output file the word names, or ''.
function outputOf(word, cwd) {
  const file = word.replace(/^\d*</, '').replace(/^~(?=\/)/, os.homedir());
  if (!file.endsWith('.output')) return '';
  try { return fs.readFileSync(path.resolve(cwd, file), 'utf8'); } catch { return ''; }
}
// Whether the word is the watcher's output: $O, or the path of a .output file that holds its lines. Every background
// task's output is a <task id>.output file, so only the content tells the watcher's apart.
const readsWatcher = (word, cwd) => READS_O.test(word) || WATCHER_LINE.test(outputOf(word, cwd));

// → whether the pipeline can drop a waits line before an events selection narrows it
function drops(stages) {
  for (const [name, ...args] of stages) {
    if (['rg', 'grep', 'egrep'].includes(name)) {
      if (args.some((a) => /^-[a-zA-Z]*v/.test(a) || a === '--invert-match')) return true;
      const pattern = args.find((a) => !a.startsWith('-'));
      if (/waits/.test(pattern)) continue;
      if (/event/.test(pattern)) return false;
      return true;
    }
    if (['head', 'tail', 'awk'].includes(name)) return true;
    if (name === 'sed' && args.some((a) => a === '-n' || /(^|[\s;/'"])d($|[\s;}'"])/.test(a))) return true;
  }
  return false;
}

process.stdout.on('error', () => {});
try {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  if (input.hook_event_name === 'PreToolUse' && input.tool_name === 'Bash') {
    const cwd = input.cwd || process.cwd();
    const commands = pipelines(String(input.tool_input?.command));
    const reading = (stages, reads) => stages.some((w) => w.some((x) => reads(x)));
    const once = commands.some((stages) => stages.some(([name]) => FILTERS.includes(name)) && reading(stages, (x) => TOLD_ONCE.test(outputOf(x, cwd))));
    const bad = commands.some((stages) => drops(stages) && reading(stages, (x) => readsWatcher(x, cwd)));
    if (once || bad) console.log(JSON.stringify({ hookSpecificOutput: {
      hookEventName: 'PreToolUse', permissionDecision: 'deny',
      permissionDecisionReason: once ? 'This wake tells you rules, settings or the quiet line, which the watcher says once and not again on the next wakes. Read the file whole with cat, with no filter.'
        : "That filter can drop waits lines, and a dropped one is a card left waiting on you unseen. Read them whole with `rg '^waits' $O`; the watcher already prints a repeat once, on one `waits still waiting:` line.",
    } }));
  }
} catch {}
process.exitCode = 0;
