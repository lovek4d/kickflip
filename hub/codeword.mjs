// The one codeword, kickflip as a word, or its alias !kf (the bang, then kf as a word; a bare kf is plain text), in any
// case, anywhere in the message, from anyone,
// the owner included: it files a Slack DM as an ask (slack-intake.mjs), and it is the only message, on Slack, a PR or
// Linear, that the orchestrator's words may answer back where it came from
// ([Every message wakes the orchestrator; only a kickflip message gets LLM words back](../docs/adr/2026-12-08-2304-every-message-wakes-the-orchestrator-and-only-a-kickflip-message-gets-llm-words-back.md)).
const NAMED = /\bkickflip\b|!kf\b/i;
// Each codeword in a message as it addresses the hub: NAMED with the punctuation against it, a greeting (hey, hi, hello)
// before that, and the commas, colons and stops after it.
const ADDRESS = new RegExp(String.raw`(?:\b(?:hey|hi|hello)\b[\s,]*)?[^\w\s]*(?:${NAMED.source})[\s,:;.!?]*`, 'gi');

export const namesKickflip = (text) => NAMED.test(text || '');

// text without its codewords and the greetings before them, spaces closed up: what the message asks past addressing
// the hub, which the router ranks the boards on (router.mjs).
export const withoutKickflip = (text) => String(text || '').replace(ADDRESS, ' ').replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').trim();

// [!kf start and !kf done on a Linear issue are the owner's taps](../docs/adr/2026-12-25-1521-kf-start-and-kf-done-on-a-linear-issue-are-the-owners-taps.md)
// A comment that is a command: !kf, then start or done as a whole word, first in the comment and in any case, with the
// rest as its message. → {command: 'start' | 'done', message}, or null for a comment that is words
export function kfCommand(text) {
  const [, command, message] = /^\s*!kf\s+(start|done)(?:\s+([^]*))?$/i.exec(text || '') || [];
  return command ? { command: command.toLowerCase(), message: (message || '').trim() } : null;
}
