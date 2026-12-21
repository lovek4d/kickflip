// The one place that reads a PR comment's or review's text to decide something, a named exception to
// [Workflow logic reads stored fields, never free text](../docs/adr/2026-12-15-1538-workflow-logic-reads-stored-fields-never-free-text.md):
// GitHub has no field for whether a review bot's body says anything past its boilerplate.
// [A review and its inline comments are one wait](../docs/adr/2026-12-10-0254-a-review-and-its-inline-comments-are-one-wait.md)

// What a review bot wraps its findings in: a <details> block, an HTML comment, Codex's heading, its "automated review
// suggestions" and "Reviewed commit" lines.
const BOILERPLATE = [/<details>[\s\S]*?<\/details>/gi, /<!--[\s\S]*?-->/g, /^#+ .*codex review.*$/gim, /^here are some automated review suggestions.*$/gim, /^\*\*reviewed commit:\*\*.*$/gim];
// What a comment says, a review's without its boilerplate: '' when that is all.
export const saidIn = (e) => (e.kind === 'review' ? BOILERPLATE.reduce((s, re) => s.replace(re, ''), e.body || '') : e.body || '').trim();
