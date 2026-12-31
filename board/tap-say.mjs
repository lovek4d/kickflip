import { sureRead } from '../shared/sure-read.mjs';
import { tapPlan } from './domain.mjs';
import { readEvents } from './files.mjs';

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

// [A tap's message names the tap it came with](../docs/adr/2026-12-24-1650-a-taps-message-names-the-tap-it-came-with.md)
// Records what the box held as the owner's message through record(kind, data), saidWith the sendId of the tap it came
// with; a tap sent again whose message the board holds already records none.
// linear: the comment the tap came in (linear-command.mjs), which its message links.
/** @param {string} site @param {{key?: string, text?: string, files?: string[], linear?: object}} body @param {string | null} sendId @param {(kind: string, data: any) => Promise<any>} record */
export async function say(site, { key, text = '', files, linear }, sendId, record) {
  if (sendId && (await sureRead("whether its message was already sent isn't known and nothing was recorded", () => readEvents(site))).some((e) => e.data?.saidWith === sendId)) return;
  await record('item-message', { key, text, files, ...(linear ? { linear } : {}), ...(sendId ? { saidWith: sendId } : {}) });
}

// [An old tap on a task never undoes a newer one](../docs/adr/2026-12-31-1240-an-old-tap-on-a-task-never-undoes-a-newer-one.md)
// The same for a tap that sets nothing since it came late (made.mjs lateTap), a Start's included: what the owner wrote
// with it is a message all the same. One with no words or files records nothing.
/** @param {string} site @param {{key?: string, text?: string, files?: string[]}} body @param {string | null} sendId @param {(kind: string, data: any) => Promise<any>} record */
export async function sayLate(site, body, sendId, record) {
  if (String(body.text || '').trim() || body.files?.length) await say(site, body, sendId, record);
}
