// [Only a cancel ends a task's Start](../docs/adr/2026-12-31-2215-only-a-cancel-ends-a-tasks-start.md)
// The owner's taps that confirm first, decided as each arrives: a Start that would stop an agent, and a request for one
// that would cancel a Start. The page asks (public/app-start-asks.js) and sends the tap confirmed.
import { REQUEST_BRIEFS } from './thread-words.mjs';

const STARTED = { staging: 'is staged', ready: 'is ready to build' };
const refuse = (words) => ({ refuse: { status: 409, words } });
const titled = (word) => word[0].toUpperCase() + word.slice(1);

// What a tap of kind, with its event's data body, does to built card ahead of its plan, the effects tap-plan.mjs gave it:
// the effects taps.mjs apply runs first, none for a tap that asks nothing, or {refuse} for one not confirmed or come too
// late.
//   {do: 'stopPlanners', key}   every agent planning the card stops
//   {do: 'cancelStart', late}   its Start is cancelled, or the tap refused with late once its build began
/** @param {any} card @param {any[]} plan @param {string} kind @param {any} body @returns {any[] | {refuse: {status: number, words: string}}} */
export function askedFirst(card, plan, kind, body) {
  if (!card) return [];
  const does = (...what) => plan.some((effect) => what.includes(effect.do));
  const { ref, planners = [] } = card;
  if (does('stage', 'startAsk') && planners.length) {
    if (body.confirmed) return [{ do: 'stopPlanners', key: card.key }];
    const who = `${planners.length === 1 ? 'an agent' : 'agents'} on it (${planners.map((p) => p.name).join(', ')})`;
    return refuse(`${ref} has ${who}, which a Start stops, so nothing changed. Tap Start again to confirm.`);
  }
  if (!does('plan', 'show', 'skill')) return [];
  const late = `${ref} began building before you confirmed, so its Start stands and no agent was asked for.`;
  if (card.lane !== 'todo') return body.confirmed ? refuse(late) : [];
  const started = STARTED[card.storedPhase];
  if (!started) return [];
  if (body.confirmed) return [{ do: 'cancelStart', late }];
  const name = does('skill') ? `/${body.skill}` : titled(REQUEST_BRIEFS[kind]);
  return refuse(`${ref} ${started}, and ${name} cancels its Start, so nothing changed. Tap ${name} again to confirm.`);
}
