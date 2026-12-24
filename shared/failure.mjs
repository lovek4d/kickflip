// [A failure's line says why, with the whole error folded under it](../docs/adr/2026-12-24-1000-a-failures-line-says-why-with-the-whole-error-folded.md)
// An error as its red status line takes it (board/hub-lines.mjs why): its message, whose first line says why, and whole,
// the full error it came from where that says more than the message.

// The first line of text with anything on it, or ''.
export const firstLine = (text) => String(text ?? '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? '';

// What a line says of a failed gh call that printed no error (gh.mjs), its command in whole.
export const NO_GH_REASON = 'GitHub gave no reason';

// A failed gh call's answer (gh.mjs gh) → {reason, whole}.
/** @param {{stderr?: string, whole?: string}} answer */
export const ghFailure = ({ stderr, whole }) => ({ reason: firstLine(stderr) || NO_GH_REASON, whole: whole ?? stderr });

// An Error that says reason and keeps whole, with fields on it.
/** @param {string} reason @param {string} [whole] @param {object} [fields] */
export const failureError = (reason, whole, fields) => Object.assign(new Error(reason), { whole, ...fields });
