// The one codeword, kickflip as a word, with or without the @ or !, or its alias !kf (the bang, then kf as a word; a
// bare kf is plain text), in any case, anywhere in the message, from anyone,
// the owner included: it files a Slack DM as an ask (slack-intake.mjs), and it is the only message, on Slack, a PR or
// Linear, that the orchestrator's words may answer back where it came from
// ([Every message wakes the orchestrator; only a kickflip message gets LLM words back](../docs/adr/2026-12-08-2304-every-message-wakes-the-orchestrator-and-only-a-kickflip-message-gets-llm-words-back.md)).
const NAMED = /\bkickflip\b|!kf\b/i;
// Each codeword in a message as it addresses the hub: NAMED with its @ or ! before it, a greeting (hey, hi, hello)
// before that, and the commas, colons and stops after it.
const ADDRESS = new RegExp(String.raw`(?:\b(?:hey|hi|hello)\b[\s,]*)?[@!]?(?:${NAMED.source})[\s,:;.!?]*`, 'gi');

export const namesKickflip = (text) => NAMED.test(text || '');

// text without its codewords and the greetings before them, spaces closed up: what the message asks past addressing
// the hub, which the router ranks the boards on (router.mjs).
export const withoutKickflip = (text) => String(text || '').replace(ADDRESS, ' ').replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').trim();
