import { tapPlan } from './domain.mjs';

// docs/adr/2026-12-17-2330-every-button-under-a-thread-box-sends-its-text.md
// The taps whose thread box sends its text and files with them: domain.mjs tapPlan's Block, Unblock (a
// condition's is card-block), Done, Reopen and Cancel.
const BOX_TAPS = ['card-hold', 'card-block','card-done', 'card-reopen', 'card-cancel'];

// tapPlan for the owner's tap of kind with its event's data body: one of BOX_TAPS carrying text or files has {do: 'say'}
// ahead of its effects (server.mjs applyTap records the text as the owner's message, before the tap's line), and the
// tap's own plan reads the tap without them. A refusal stands as it is.
export function tapPlanSaying(card, kind, body, cards) {
  const said = BOX_TAPS.includes(kind) && (String(body.text || '').trim() || body.files?.length);
  const plan = tapPlan(card, kind, said ? { ...body, text: '', files: [] } : body, cards);
  return said && Array.isArray(plan) ? [{ do: 'say' }, ...plan] : plan;
}
