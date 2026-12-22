// docs/adr/2026-11-03-1731-each-board-reviews-incoming-prs-that-touch-its-work.md
// data/reviews.json {<number>: {number, title, author, url, touches, asked, head, state: posted|needs, text, review_url?,
// at}}: the session's review of an incoming PR, at the head the hub's poll last listed for it in data/incoming.json, or
// at the head its last review saw once the PR has left that list (board/auto-review.mjs reviewsOf).
import path from 'node:path';
import { editJSON, readJSON } from './files.mjs';

const reviewsFile = (site) => path.join(site, 'data', 'reviews.json');
export const readReview = async (site, number) => (await readJSON(reviewsFile(site), {}))[number];

// Saves the PR's review over the one stored, unless stands(stored) says that one was recorded meanwhile and is to stay.
/** @param {string} site @param {any} pr @param {{state: string, text: string, review_url?: string}} review @param {(stored: any) => boolean} [stands] */
export async function saveReview(site, { number, title, author, url, touches = [], asked = false, head }, { state, text, review_url }, stands = () => false) {
  const file = reviewsFile(site);
  await editJSON(file, (records) => {
    if (records[number] && stands(records[number])) return;
    records[number] = { number: Number(number), title, author, url, touches, asked, head, state, text, ...(review_url ? { review_url } : {}), at: new Date().toISOString() };
  });
  return { file, lines: [] };
}
