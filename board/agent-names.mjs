// What the board calls an agent in a card's thread and run rows, from its record.
import { ADAPTERS } from '../shared/run-log.mjs';
import { plans, REVIEWER, rowOf } from './agent-kinds.mjs';

// The model the agent runs: a Claude kind's record holds it as model (opus or sonnet), a record without one reads from
// its kind (a legacy opus or sonnet, run-log.mjs providerOf), else its kind's adapter's model.
const MODEL_NAMES = { opus: 'Claude Opus', sonnet: 'Claude Sonnet', codex: 'Codex' };
export const modelName = ({ model, kind }) => MODEL_NAMES[model] || MODEL_NAMES[kind] || MODEL_NAMES[ADAPTERS[kind]?.model] || null;

// [Agents have a model setting, and every run a thinking level](../docs/adr/2026-12-26-0420-agents-have-a-model-setting-and-every-run-a-thinking-level.md)
// What an ended run's row reads: title, its role ("Builder", "Grill planner"), and ran, its model and thinking level
// ("Sonnet high"). Nothing for a run whose record keeps no level.
const SHORT_NAMES = { opus: 'Opus', sonnet: 'Sonnet' };
export const ranAt = (a) => (a.effort && SHORT_NAMES[a.model] ? { title: plans(a) ? rowOf(a).title : a.label ?? 'Builder', ran: `${SHORT_NAMES[a.model]} ${a.effort}` } : {});

// "Claude Opus agent", "Claude Sonnet agent", "Codex benchmarks": the model once, never "Claude Opus · Opus agent"
// (owner, question int42-agents-look; owner ask on #89). A label's builder or implementer reads agent, since Build
// means the package (docs/adr/2026-12-21-1230-the-todo-button-reads-start.md). A planner with a model is named by its
// kind: "Claude Sonnet prototype", "Claude Opus grill". A kind that is no model keeps its own word ("Prototype sketch").
// A skill's run is named by what the owner typed, "/grill-me".
export function agentName(a) {
  if (a.skill) return `/${a.skill}`;
  // docs/adr/2026-11-16-2300-review-in-a-thread-launches-a-reviewer.md: the owner's prototype pick names it Reviewer.
  if (a.kind === REVIEWER) return 'Reviewer';
  const model = modelName(a);
  const { kind } = a;
  const label = a.label?.replace(/\b(?:builder|implementer)\b/, 'agent').replace(/\b(?:Builder|Implementer)\b/, 'Agent');
  const lower = (t) => t[0].toLowerCase() + t.slice(1);
  if (model && plans(a)) return `${model} ${kind}`;
  if (model) return `${model} ${lower(label?.replace(/^(?:claude\s+)?(?:opus|sonnet|codex)\b\s*/i, '') || 'agent')}`;
  const k = kind ? kind[0].toUpperCase() + kind.slice(1) : '';
  if (!k) return label || 'Agent';
  if (!label) return k;
  return label.toLowerCase().includes(kind.toLowerCase()) ? label : `${k} ${lower(label)}`;
}
