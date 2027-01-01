// The owner's taps and requests, which the page and the board both read, and the skill a message starts with, which the
// page's boxes read: the page loads this before ui.js, and board/requests.mjs runs it in node:vm. Needs ui-icon-text.js.
// docs/adr/2026-12-02-2200-the-page-reads-its-requests-from-one-table.md
// docs/adr/2026-12-22-0015-a-slash-name-runs-a-claude-code-skill-beside-the-work.md
(function () {
  const { LINES } = globalThis.BoardUI;
  // One row each, in the request row's order: flag, the row's name for it; event, the event a card's or a question's
  // request sends (domain.mjs REQUEST_COMMANDS); brief, what an ask carries as its request (a kind of brief, or visual,
  // which the orchestrator answers: todo-phase.mjs oweRequest); words, the board's words for it. The thread's request row, the questions sheet,
  // the New task box and the outbox's lines all read it.
  const REQUESTS = [
    { flag: 'grill', event: 'grill-more', brief: 'grill' },
    { flag: 'prototype', event: 'prototype-request', brief: 'prototype' },
    { flag: 'visual', event: 'visual-request', brief: 'visual' },
  ].map((r) => ({ ...r, words: LINES[r.brief].words }));
  // The request whose field (flag, event or brief) is value, or undefined.
  const requestBy = (field, value) => REQUESTS.find((r) => r[field] === value);

  // [Taps are a module of their own, and each kind is described once](../../docs/adr/2026-12-31-1610-taps-are-a-module-of-their-own-and-each-kind-is-described-once.md)
  // Each kind of the owner's taps and sends, from its event's data (intent among it):
  //   name      what the send is called on its own: a button's words, or what the tap changed
  //   rule      how it joins what is already there ([What you change goes straight into the device's copy](../../docs/adr/2026-12-31-2130-what-you-change-goes-straight-into-the-devices-copy.md)):
  //             newest wins unless it says; first wins, done already once its task had it (board/first-wins.mjs); append
  //   line      the command of the thread line it writes (LINES); sending, that line's words until the board has it, where
  //             they differ; of, what the line names after its words: text, or {key, ref?} for a task
  //   footer    its words in the footer of the message it goes with; waits, a session picks its line up
  //   refused   what one the board refused reads on its card, before the board's reason
  //   act       the act of the button it is, which ui-snapshot.js TAPPED draws and ui-card-actions.js tapBusy holds
  //   flip, on  the mark it puts on or takes off, which ui-snapshot.js FLIPS draws, and which of the two
  //   part      what of its task it sets, as task-parts.mjs keeps its time (state, unless it says); null for nothing
  //   solo      it goes from this page alone, never kept on the device, so one that starts or stops something on the host
  //             has no rule: part, whose newer tap takes it back, and on,
  //             the thread button that shows it, for one with no line
  //   undo      the fields that make it the tap undoing it; stays, for one with none or come too late for one, what it
  //             already did ("done" where it doesn't say)
  //   box       a thread box's text and files go with it; versioned, it is refused on a task moved from the version it
  //             was drawn from; live, a board copied under another HOME refuses it
  const nameless = (s) => String(s ?? '').toLowerCase();
  const TAPS = {
    'item-message': ({ intent }) => ({ part: null, undo: { kind: 'card-cancel' }, stays: 'started',
      ...(intent === 'build' ? { name: 'Start', line: 'staged', footer: 'Start', refused: 'Not started', act: 'build', part: 'state', rule: 'first wins' } : { name: 'Message', rule: 'append' }) }),
    'skill-run': ({ skill }) => ({ rule: 'append', name: `/${skill}`, part: null, stays: 'started' }),
    ...Object.fromEntries(REQUESTS.map((r) => [r.event, () => ({ rule: 'append', name: r.words, line: r.brief, footer: r.words, waits: true, act: r.flag, part: null })])),
    'card-done': () => ({ name: 'Done', line: 'done', refused: 'Not done', act: 'finish', undo: { kind: 'card-reopen' }, box: true, versioned: true }),
    'card-reopen': () => ({ name: 'Reopen', line: 'reopened', refused: 'Not reopened', act: 'reopen', undo: { kind: 'card-done' }, box: true, versioned: true }),
    'card-cancel': () => ({ rule: 'first wins', name: 'Cancel', line: 'cancelled', refused: 'Not cancelled', act: 'cancel', stays: 'discussing', box: true, versioned: true }),
    'card-hold': ({ hold }) => ({ box: true, versioned: true, ...(hold ? { name: 'Block', line: 'hold', refused: 'Not blocked', act: 'hold', undo: { hold: false } }
      : { name: 'Unblock', line: 'resume', refused: 'Not unblocked', act: 'resume', stays: 'unblocked' }) }),
    // A condition is Block's or Unblock's tap, from its Blocked by chip too; a blocker's is no button's.
    'card-block': ({ dep, ref, until, on }) => ({ box: true, undo: { on: !on }, ...(until !== undefined
      ? on ? { name: 'Block', line: 'blocked-until', of: String(until).trim(), refused: 'Not blocked', act: 'hold' } : { name: 'Unblock', line: 'until-cleared', refused: 'Not unblocked', act: 'resume' }
      : { of: { key: dep, ref }, part: `blocker ${dep}`, ...(on ? { name: 'Blocker added', line: 'blocked-by', refused: 'Blocker not added' } : { name: 'Blocker removed', line: 'blocker-removed', refused: 'Blocker not removed' }) }) }),
    'card-merge': ({ anyway }) => ({ rule: 'first wins', name: 'Merge', line: 'merge', ...(anyway ? { sending: 'Merge anyway requested' } : {}), refused: 'Not merged', act: 'merge', stays: 'merging', versioned: true, live: true }),
    'card-ready': () => ({ rule: 'first wins', name: 'Ready', line: 'pr-ready', refused: 'Not marked ready', act: 'ready', stays: 'ready', live: true }),
    'card-bump': () => ({ name: 'Bump', line: 'bumped', refused: 'Not bumped', flip: 'bump', on: true, part: 'bump', undo: { kind: 'card-unbump' } }),
    'card-unbump': () => ({ name: 'Unbump', line: 'unbumped', refused: 'Not unbumped', flip: 'bump', on: false, part: 'bump', undo: { kind: 'card-bump' } }),
    'card-bell': ({ on }) => ({ flip: 'bell', on: Boolean(on), part: 'bell', undo: { on: !on },
      ...(on ? { name: 'Notify me', line: 'belled', refused: 'Notify me not set' } : { name: 'Stop notifying me', line: 'unbelled', refused: 'Bell not taken off' }) }),
    'card-force': ({ on }) => ({ flip: 'force', on: Boolean(on), part: 'force', undo: { on: !on },
      ...(on ? { name: 'Force run', line: 'forced', refused: 'Force run not on' } : { name: 'Turn off Force run', line: 'unforced', refused: 'Force run not off' }) }),
    // A tag is one whatever its case.
    'card-tag': ({ tag, on }) => ({ of: tag, flip: 'tag', on: Boolean(on), part: `tag ${nameless(tag)}`, undo: { on: !on },
      ...(on ? { name: `Tag ${tag} added`, line: 'tagged', refused: 'Tag not added' } : { name: `Tag ${tag} removed`, line: 'untagged', refused: 'Tag not removed' }) }),
    'card-reviewer': ({ reviewer, name, on }) => ({ of: name, flip: 'reviewer', on: Boolean(on), part: `reviewer ${reviewer}`, undo: { on: !on },
      ...(on ? { name: `Reviewer ${name} added`, line: 'reviewer-added', refused: 'Reviewer not added' } : { name: `Reviewer ${name} removed`, line: 'reviewer-removed', refused: 'Reviewer not removed' }) }),
    'card-relate': ({ other, on }) => ({ of: { key: other }, part: `relate ${other}`, undo: { on: !on },
      ...(on ? { name: 'Link added', line: 'related', refused: 'Link not added' } : { name: 'Link removed', line: 'unrelated', refused: 'Link not removed' }) }),
    // Its part is the board's, whichever task it was tapped on.
    'tag-archive': ({ tag, on }) => ({ of: tag, part: `archive ${nameless(tag)}`, undo: { on: !on },
      ...(on ? { name: `Tag ${tag} archived`, line: 'tag-archived', sending: 'Archived the tag' } : { name: `Tag ${tag} restored`, line: 'tag-restored', sending: 'Restored the tag' }) }),
    build: () => ({ name: 'Build', line: 'served', part: null, solo: { part: 'build' }, stays: 'building' }),
    kill: () => ({ name: 'Kill build', line: 'killed', part: null, solo: { part: 'build' }, stays: 'killed' }),
    'script-run': () => ({ rule: 'first wins', name: 'Run script', line: 'script-ran', part: null, solo: { part: 'script' }, stays: 'running', live: true }),
    'script-decline': () => ({ rule: 'first wins', name: 'Decline script', line: 'script-declined', part: null, solo: { part: 'script' }, stays: 'declined' }),
    'recommend-send': () => ({ name: 'Send reply', part: null, solo: { part: 'reply', on: 'data-recommend-send' } }),
    'recommend-dismiss': () => ({ name: 'Skip reply', part: null, solo: { part: 'reply', on: 'data-recommend-dismiss' } }),
    'tests-stop': () => ({ name: 'Stop tests', part: null, solo: { part: 'tests', on: 'data-tests-stop' } }),
    'agent-stop': () => ({ name: 'Stop agent', part: null, solo: { part: 'agent', on: 'data-agent-stop' } }),
    ask: () => ({ rule: 'append', name: 'New task', part: null }),
    'ask-withdrawn': () => ({ rule: 'first wins', name: 'Delete', part: null, stays: 'deleted' }),
  };
  // The description of a tap of kind with its event's data. {} for a kind there is none of, which only a send another
  // version of the page left in the outbox, or an event that is no tap, can be: tapKind refuses to make one.
  const describeTap = (kind, data = {}) => (Object.hasOwn(TAPS, kind) ? { part: 'state', ...TAPS[kind](data) } : { part: null });
  // The same for an entry of a page's outbox (app-outbox.js).
  const tapOf = ({ kind = 'item-message', intent = undefined, fields = {} }) => describeTap(kind, { ...fields, intent });
  // The entry's tap the other way, as one being taken back draws.
  const undone = (m) => {
    const { kind = m.kind, ...fields } = tapOf(m).undo;
    return { ...m, kind, fields: { ...m.fields, ...fields } };
  };
  // kind, which a page is about to send, or an error for one with no description.
  const tapKind = (kind) => { if (Object.hasOwn(TAPS, kind)) return kind; throw new Error(`No description of a tap of kind ${kind}: add it to ui-requests.js TAPS`); };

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
    if (!names.includes(name)) throw refused(`/${name} not found, message not sent`);
    return { skill: name, text: typed.slice(name.length + 1).trim() };
  };
  // What the owner typed for a send carrying {skill?, text?}, as the page and the thread show it.
  const typedText = ({ skill, text = '' }) => (skill ? `/${skill} ${text}`.trim() : text);
  Object.assign(globalThis.BoardUI, { REQUESTS, requestBy, TAPS, describeTap, tapOf, undone, tapKind, skillIn, typedText });
})();
