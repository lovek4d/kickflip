// The one codeword, kickflip as a word, with or without the @ or !, or its alias !kf (the bang, then kf as a word; a
// bare kf is plain text), in any case, anywhere in the message, from anyone,
// the owner included: it files a Slack DM as an ask (slack-intake.mjs), and it is the only message, on Slack, a PR or
// Linear, that the orchestrator's words may answer back where it came from
// ([Every message wakes the orchestrator; only a kickflip message gets LLM words back](../docs/adr/2026-12-08-2304-every-message-wakes-the-orchestrator-and-only-a-kickflip-message-gets-llm-words-back.md)).
const NAMED = /\bkickflip\b|!kf\b/i;

export const namesKickflip = (text) => NAMED.test(text || '');
