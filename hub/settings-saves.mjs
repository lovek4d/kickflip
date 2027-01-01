// Hub settings' saves: who makes them, and the settings that save one value posted as a form.
import { OWNER, asActor } from '../board/actor.mjs';
import { saveBoardDefault } from '../board/settings.mjs';
import { BOARD_DEFAULT_KEYS, THINKING_MODELS, THINKING_RUNS, setAgentModel, setBuildersNormalPriority, setClaudeModel, setOrchestratorModel, setResumeUpTo, setSplitPRsOver, setTasksInProgress, setTestsNormalPriority, setThinking } from '../shared/hub-settings.mjs';

// Runs run(), the answer to a request for url, as the owner on a /_hub/settings/ path, which only a signed-in device
// reaches, so each setting's audit line (shared/setting-audit.mjs) names the owner. Any other path keeps the hub as its
// actor, since it may start the hub's own work.
export const savedByOwner = (url, run) => (url.pathname.startsWith('/_hub/settings/') ? asActor(OWNER, run) : run());

// The Board defaults section's models, thinking levels (<runs>-<model>-thinking) and Auto settings, and the Capacity
// section's numbers, by path, each handler taking the posted form. log(line) hears each board a Board default reached.
export const valueSettings = (log) => ({
  '/_hub/settings/claude-model': (form) => setClaudeModel(form.get('value')),
  '/_hub/settings/agent-model': (form) => setAgentModel(form.get('value')),
  '/_hub/settings/orchestrator-model': (form) => setOrchestratorModel(form.get('value')),
  ...Object.fromEntries(THINKING_RUNS.flatMap((runs) => THINKING_MODELS.map((model) => [`/_hub/settings/${runs}-${model}-thinking`, (form) => setThinking(runs, model, form.get('value'))]))),
  ...Object.fromEntries(BOARD_DEFAULT_KEYS.map((key) => [`/_hub/settings/${key.replace(/_/g, '-')}`, async (form) => {
    const from = key === 'pull_issues' && form.get('from') ? { from: form.get('from') } : {};
    for (const line of await saveBoardDefault(key, form.get('value'), from)) log(`board defaults: ${line}`);
  }])),
  '/_hub/settings/tasks-in-progress': (form) => setTasksInProgress(form.get('value')),
  '/_hub/settings/resume-up-to': (form) => setResumeUpTo(form.get('value')),
  '/_hub/settings/split-prs-over': (form) => setSplitPRsOver(form.get('value')),
  '/_hub/settings/builders-normal-priority': (form) => setBuildersNormalPriority(form.get('value')),
  '/_hub/settings/tests-normal-priority': (form) => setTestsNormalPriority(form.get('value')),
});
