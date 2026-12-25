// `attach-start.mjs <route>`, forked by attach.mjs: starts the board's orchestrator as the hub's start flow does, then
// tells the parent {} or {error, reason}. The parent may have ended by then, which changes nothing here.
import { actAs, kickflipActor } from '../board/actor.mjs';
import { startOrchestrator } from './sessions.mjs';

actAs(kickflipActor());
let answer = {};
try { await startOrchestrator(process.argv[2]); } catch (e) {
  // The hub's own start flow started it while this one waited for the session lock.
  if (e.reason !== 'live') answer = { error: e.message, reason: e.reason ?? 'failed' };
}
if (process.connected) process.send(answer, () => { if (process.connected) process.disconnect(); });
