// The one codeword that reaches the orchestrator from outside the board, in a Slack DM or thread (slack-intake.mjs) and
// in a comment on a board's Linear issue (tickets/linear-comments.mjs): kickflip as a word, with or without the @, in any case,
// anywhere in the message, from anyone, the owner included
// (docs/adr/2026-12-05-1458-comments-on-a-boards-linear-issues-reach-its-tasks.md).
const NAMED = /\bkickflip\b/i;

export const namesKickflip = (text) => NAMED.test(text || '');
