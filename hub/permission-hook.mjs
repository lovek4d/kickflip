#!/usr/bin/env node
// The PermissionRequest hook of a session started before permissions.denyInsteadOfPrompting (board/agents.mjs
// BG_SETTINGS): it refuses the prompt at once, since with this file gone the session stops on a dialog nobody sees. No
// new session names it
// ([A board session refuses instead of prompting](../docs/adr/2026-12-21-2030-a-board-session-refuses-instead-of-prompting.md)).
console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: {
  behavior: 'deny', message: "Nobody can answer a permission prompt here; find another way, or ask this as an open question on your board's task.",
} } }));
