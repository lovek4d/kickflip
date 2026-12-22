// The checks of a question's options as it is added (questions.mjs checkQuestions), read from the question alone: each
// option's label, detail and diagram, and the option the overnight triage suggests.
import { bool, fail, onlyKeys, optional, text } from './checks.mjs';

// docs/adr/2026-10-29-1639-a-questions-takes-show-inline.md: rows of at most 4 boxes {text, tone?, to?}, `to` naming boxes of the
// next row, and a diagram always comes with its practice lines.
const DIAGRAM_TONES = ['quiet', 'info', 'notice', 'danger', 'success'];
function checkDiagram(o, at) {
  if ((o.diagram === undefined) !== (o.practice === undefined)) fail(`${at} needs diagram and practice together`);
  if (o.diagram === undefined) return;
  const rows = o.diagram;
  if (!Array.isArray(rows) || !rows.length) fail(`${at}.diagram must be a non-empty array of rows`);
  rows.forEach((row, r) => {
    if (!Array.isArray(row) || !row.length || row.length > 4) fail(`${at}.diagram[${r}] must be a row of 1 to 4 boxes`);
    row.forEach((b, n) => {
      const box = `${at}.diagram[${r}][${n}]`;
      onlyKeys(b, ['text', 'tone', 'to'], box);
      text(b.text, `${box}.text`);
      optional(b.tone, (v) => (DIAGRAM_TONES.includes(v) ? v : fail(`${box}.tone takes ${DIAGRAM_TONES.join(', ')}`)));
      optional(b.to, (v) => (Array.isArray(v) && r + 1 < rows.length && v.every((t) => Number.isInteger(t) && t >= 0 && t < rows[r + 1].length)
        ? v : fail(`${box}.to must list boxes of the next row by index`)));
    });
  });
  if (!Array.isArray(o.practice) || !o.practice.length) fail(`${at}.practice must be a non-empty array of lines`);
  o.practice.forEach((l, n) => text(l, `${at}.practice[${n}]`));
}

// An option label made only of short codes, such as "L4 and L1", means nothing unless its detail says what they are.
const CODES_ONLY = /^[A-Z]\d+( and [A-Z]\d+)*$/;
export function checkOptions(options, name) {
  if (!Array.isArray(options) || !options.length) fail(`${name}.options must be a non-empty array`);
  const ids = new Set();
  options.forEach((o, i) => {
    const at = `${name}.options[${i}]`;
    onlyKeys(o, ['id', 'label', 'recommended', 'existing', 'detail', 'diagram', 'practice'], at);
    checkDiagram(o, at);
    if (ids.has(text(o.id, `${at}.id`))) fail(`${name} has two options with id "${o.id}"`);
    ids.add(o.id);
    if (text(o.label, `${at}.label`).startsWith(`${o.id}. `)) fail(`${at}.label starts with "${o.id}. ", but the page adds the option letter itself`);
    optional(o.recommended, (v) => bool(v, `${at}.recommended`));
    optional(o.existing, (v) => bool(v, `${at}.existing`));
    optional(o.detail, (v) => (typeof v === 'string' ? v : fail(`${at}.detail must be text`)));
    if (CODES_ONLY.test(o.label.trim()) && !o.detail?.trim()) fail(`${at}.label "${o.label}" is only codes with no detail; a question stands alone, so say what each one is in the label or the detail`);
  });
  if (options.filter((o) => o.recommended).length > 1) fail(`${name} recommends more than one option`);
  if (options.filter((o) => o.existing).length > 1) fail(`${name} marks more than one option existing`);
}

// docs/adr/2026-11-04-2200-overnight-triage-suggests-your-earlier-answers.md
// The option the overnight triage is confident the owner already chose, from their answer on an earlier card: the
// task's ref and the answer as they gave it. With a reason, the option is preselected for that reason alone, such as
// onboarding's for a script the repo already has (docs/adr/2026-11-23-1730-onboarding-asks-per-script-and-files-a-task-for-each.md).
export function checkSuggested(s, options, at) {
  onlyKeys(s, ['option', 'task', 'answer', 'reason'], at);
  if (!options.some((o) => o.id === text(s.option, `${at}.option`))) fail(`${at}.option names no option "${s.option}"`);
  if (s.reason === undefined) {
    text(s.task, `${at}.task`);
    text(s.answer, `${at}.answer`);
  } else {
    text(s.reason, `${at}.reason`);
    optional(s.task, (v) => text(v, `${at}.task`));
    optional(s.answer, (v) => text(v, `${at}.answer`));
  }
}
