// The owner's requests and the one parse of their slash words, which the page and the board's intake both read: the page
// loads this before ui.js, and board/requests.mjs runs it in node:vm, so a typed word is its button's intent wherever
// the words come from. Needs nothing else.
// docs/adr/2026-12-02-2200-the-page-reads-its-requests-from-one-table.md
// docs/adr/2026-12-09-0336-a-slash-word-is-its-buttons-intent-from-every-source.md
(function () {
  // One row each, in the request row's order, then research, which has no button and is asked for only by its word:
  // flag, the row's and a slash word's name; event, the event a card's or a question's request sends (domain.mjs
  // REQUEST_COMMANDS); brief, the brief kind an ask carries as its request (domain.mjs BRIEF_KINDS); words, the board's
  // words for it (domain.mjs COMMANDS). The thread's request row, the questions sheet, the New task box, the outbox's
  // lines and the board's intake all read it.
  const REQUESTS = [
    { flag: 'grill', event: 'grill-more', brief: 'grill', words: 'Grill requested' },
    { flag: 'prototype', event: 'prototype-request', brief: 'prototype', words: 'Prototype requested' },
    { flag: 'visual', event: 'visual-request', brief: 'visual', words: 'Visual requested' },
    { flag: 'review', event: 'review-request', brief: 'reviewer', words: 'Review requested' },
    { flag: 'research', event: 'research-request', brief: 'research', words: 'Research requested' },
  ];
  // The request whose field (flag, event or brief) is value, or undefined.
  const requestBy = (field, value) => REQUESTS.find((r) => r[field] === value);
  // A /grill, /prototype, /visual, /review or /research word anywhere in a message, the last one winning, and the message
  // without it: {flag, text}. /artifact, the visual's old word, still asks for one.
  // docs/adr/2026-11-19-0930-review-sits-in-every-request-row.md
  const SLASH = /(^|\s)\/(grill|prototype|artifact|visual|review|research)(?=\s|$)/g;
  const slashOf = (value) => {
    const flag = [...value.matchAll(SLASH)].pop()?.[2] ?? null;
    return { flag: flag === 'artifact' ? 'visual' : flag, text: value.replace(SLASH, '$1').replace(/ {2,}/g, ' ').trim() };
  };
  Object.assign(globalThis.BoardUI ||= {}, { REQUESTS, requestBy, slashOf });
})();
