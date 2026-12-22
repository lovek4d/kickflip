// [Every land keeps its times](../docs/adr/2026-12-22-0610-every-land-keeps-its-times.md)
// Where the time of each land that ended went, waiting to test, testing and landing, and that of each hand-back's own
// tests, for the figures command.
import { readArchive } from './cards.mjs';
import { covered, tasksBySource } from './task-times.mjs';
import { localDay } from '../shared/retention.mjs';

/** @typedef {import('./stored.d.ts').Item} Item */
/** @typedef {import('./stored.d.ts').LandTimes} LandTimes */
/** @typedef {import('./stored.d.ts').LandTry} LandTry */

// The time from a land's start to its end, split so its parts add up to it: waiting for a test turn and a busy host,
// testing, and landing, which is all the rest (the rebase, the land lock, the fast-forward and the push). why is each of
// its test runs' own, in order: tries is every try of the land's, those that started in these times being its runs.
/** @param {LandTimes} times @param {LandTry[]} tries */
export function splitLand({ asked, waits = [], ended }, tries) {
  const [from, to] = [Date.parse(asked), Date.parse(ended)];
  const own = tries.filter((t) => t.at >= asked && t.at <= ended);
  const waited = covered(waits, from, to);
  const tested = covered(own.map((t) => ({ from: t.at, to: t.ended })), from, to);
  return { ms: to - from, waited_ms: waited, tested_ms: tested, landing_ms: to - from - waited - tested, why: own.map((t) => t.why) };
}

// Every task of the board as {key, title, item}.
async function tasks(site) {
  return (await tasksBySource(site, await readArchive(site))).flatMap(({ slug, items }) => items.map((item) => ({ key: `${slug}/${item.id}`, title: item.title, item })));
}

// Each land of the board's tasks that ended, on the local day it did. One still running is in none yet.
/** @param {string} site */
export async function landRows(site) {
  return (await tasks(site)).flatMap(({ key, title, item }) => [...item.past_lands ?? [], item.land ?? {}]
    .flatMap(({ times = [], tries = [] }) => times.filter((t) => t.ended)
      .map((t) => ({ key, title, ended: t.ended, end: t.end, day: localDay(new Date(t.ended)), ...splitLand(t, tries) }))));
}

// Each test run of a hand-back, on the local day it started. One with no end was stopped or still runs: how long it
// tested isn't known, so it is null.
/** @param {string} site */
export async function handBackRows(site) {
  return (await tasks(site)).flatMap(({ item }) => (item.hand_back_tests ?? []).map(({ asked, at, ended, result }) => ({
    day: localDay(new Date(at)), waited_ms: Date.parse(at) - Date.parse(asked), tested_ms: ended ? Date.parse(ended) - Date.parse(at) : null, result: result ?? null,
  })));
}
