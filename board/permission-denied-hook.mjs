#!/usr/bin/env node
// A Claude Code PermissionDenied hook for a headless agent the board launches (agents.mjs denialHookSettings): auto mode
// refused one of its calls, of any tool, so the refusal goes on its run's row as a red line
// (denials.mjs recordDenial). Its arguments are the board's site folder, the card and the agent; its stdin the hook's
// input. The hook can't reverse the refusal, so it prints nothing, and it exits 0 whether or not the line was written.
import { recordDenial } from './denials.mjs';

const [site, key, agent] = process.argv.slice(2);
process.stdin.setEncoding('utf8');
let raw = '';
for await (const chunk of process.stdin) raw += chunk;
await recordDenial(site, key, agent, JSON.parse(raw)).catch(() => {});
