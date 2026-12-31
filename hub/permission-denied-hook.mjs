#!/usr/bin/env node
// A Claude Code PermissionDenied hook for the sessions the hub starts and resumes (board/agents.mjs BG_SETTINGS): auto mode
// refused a call of any tool, so it hands the hook's input to the hub on this host, which puts it on the card it was
// about as a red line (board/denials.mjs noteDenial). The hook can't reverse the refusal, so it prints nothing and
// always exits 0, whether or not the hub answered.
import { hubAddress } from '../shared/hub-call.mjs';

process.stdin.setEncoding('utf8');
let raw = '';
for await (const chunk of process.stdin) raw += chunk;
// The input goes on as it came, and a stopping hub takes it (own-pages.mjs), so it isn't a callHub.
await fetch(hubAddress('/_hub/permission-denied'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw, signal: AbortSignal.timeout(5000) }).catch(() => {});
