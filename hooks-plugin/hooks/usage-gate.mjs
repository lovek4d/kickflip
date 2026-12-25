#!/usr/bin/env node
// The pause line's hook (docs/adr/2026-11-01-1710-work-pauses-at-the-pause-line.md): SessionStart and UserPromptSubmit
// say paused or Keep going, and PreToolUse denies new agents while paused.
import fs from 'node:fs';
import { readUsageGate, pauseReason, pauseUntilWords } from '../../shared/usage-gate.mjs';

process.stdout.on('error', () => {});
try {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  const gate = readUsageGate();
  if (input.hook_event_name === 'PreToolUse') {
    if (gate.state === 'paused' && ['Agent', 'Task'].includes(input.tool_name)) console.log(JSON.stringify({ hookSpecificOutput: {
      hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: pauseReason(gate),
    } }));
  } else if (['SessionStart', 'UserPromptSubmit'].includes(input.hook_event_name)) {
    const why = gate.manual ? 'The owner paused the hub' : `Claude's usage is past the pause line (${gate.pause_at}%)`;
    if (gate.state === 'paused') console.log(`${why}. Running steps finish; builders and agents are paused ${pauseUntilWords(gate.resets_at)}; keep sorting, readying and answering.`);
    else if (gate.state === 'going') console.log(`Keep going is on: work runs past the pause line until ${gate.resets_at}, spending usage.`);
  }
} catch {}
process.exitCode = 0;
