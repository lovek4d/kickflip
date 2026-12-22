// The owner's requests, which the page and the board both read, and the skill a message starts with, which the page's
// boxes read: the page loads this before ui.js, and board/requests.mjs runs it in node:vm. Needs nothing else.
// docs/adr/2026-12-02-2200-the-page-reads-its-requests-from-one-table.md
// docs/adr/2026-12-22-0015-a-slash-name-runs-a-claude-code-skill-beside-the-work.md
(function () {
  // One row each, in the request row's order: flag, the row's name for it; event, the event a card's or a question's
  // request sends (domain.mjs REQUEST_COMMANDS); brief, the brief kind an ask carries as its request (domain.mjs
  // BRIEF_KINDS); words, the board's words for it (domain.mjs COMMANDS). The thread's request row, the questions sheet,
  // the New task box and the outbox's lines all read it.
  const REQUESTS = [
    { flag: 'grill', event: 'grill-more', brief: 'grill', words: 'Grill requested' },
    { flag: 'prototype', event: 'prototype-request', brief: 'prototype', words: 'Prototype requested' },
    { flag: 'visual', event: 'visual-request', brief: 'visual', words: 'Visual requested' },
    { flag: 'review', event: 'review-request', brief: 'reviewer', words: 'Review requested' },
    { flag: 'research', event: 'research-request', brief: 'research', words: 'Research requested' },
  ];
  // The request whose field (flag, event or brief) is value, or undefined.
  const requestBy = (field, value) => REQUESTS.find((r) => r[field] === value);

  // /name as the first word of a box: letters, digits, "-", "_" and a plugin's ":", so a path is no name.
  const SKILL = /^\/([a-z0-9][\w:-]*)(?=\s|$)/i;
  // A refusal the box shows as it stands, its words kept.
  const refused = (reason) => Object.assign(new Error(reason), { reason });
  // The skill value starts with, and the words after it: {skill, text}, or null when it starts with none. list() is the
  // board's skill names (GET /api/skills); a name not among them is refused, and so is any while the list can't be read.
  const skillIn = async (value, list) => {
    const typed = value.trim();
    const name = SKILL.exec(typed)?.[1];
    if (!name) return null;
    let names;
    try { names = await list(); } catch (e) { throw refused(`Couldn’t run /${name}: ${e.reason ?? e.message}`); }
    if (!names.includes(name)) throw refused(`/${name} isn’t a skill on this board. Your words are still here.`);
    return { skill: name, text: typed.slice(name.length + 1).trim() };
  };
  // What the owner typed for a send carrying {skill?, text?}, as the page and the thread show it.
  const typedText = ({ skill, text = '' }) => (skill ? `/${skill} ${text}`.trim() : text);
  Object.assign(globalThis.BoardUI ||= {}, { REQUESTS, requestBy, skillIn, typedText });
})();
