#!/usr/bin/env node
// The pause line's hook (docs/adr/2026-11-01-1710-work-pauses-at-the-pause-line.md): SessionStart and UserPromptSubmit
// say paused or Keep going, and PreToolUse denies new agents while paused. The agent of a task on Force run hears and is
// denied only what holds that task ([Force run runs one task past every hold but the limit itself](../../docs/adr/2026-12-29-1400-force-run-runs-one-task-past-every-hold-but-the-limit.md)).
import fs from 'node:fs';
import { gateFor, readUsageGate, pauseReason, pauseUntilWords } from '../../shared/usage-gate.mjs';

// Whether this session is an agent the board launched on a task on Force run, by its launch stamp (board/actor.mjs).
async function forced() {
  const { run, site } = JSON.parse(process.env.KICKFLIP_ACTOR || '{}');
  return Boolean(run && site) && (await import('../../board/owner-marks.mjs')).isForced(site, run.key);
}

process.stdout.on('error', () => {});
try {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  const all = readUsageGate();
  const gate = all.state === 'normal' ? all : gateFor(all, await forced().catch(() => false));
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
