// The progress bar every bar on the board draws from: an In Progress card's five build phases (ui-cards.js), and a
// cloning board's one section (ui-sidebar.js)
// (docs/adr/2026-11-06-0038-a-progress-bar-pulses-one-step-at-a-time.md). It needs nothing else, since hub/hub.mjs
// renders the shell's first sidebar with it in a vm context. cards.css draws the bars.
(function () {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // {count, done, now, percent, dim, label}, or null for no bar. done counts the steps reached, filled; now is the
  // index of the one step still running, which pulses, so no bar can draw two. percent fills the step after the done
  // ones that far. A dim bar draws its running step filled, without the pulse.
  function progressBar(bar) {
    if (!bar) return '';
    const { count, done, now, percent, dim, label } = bar;
    const step = (i) => (i === now ? `<i class="${dim ? 'done' : 'now'}"></i>` : i < done ? '<i class="done"></i>'
      : i === done && percent !== undefined ? `<i class="fill" style="--p:${percent}%"></i>` : '<i class=""></i>');
    return `<span class="phase-bars${dim ? ' dim' : ''}" role="img" aria-label="${esc(label)}" title="${esc(label)}">${Array.from({ length: count }, (_, i) => step(i)).join('')}</span>`;
  }
  // Every pulse on the page beats on one clock: each one that starts is set to the document timeline's origin, so a
  // card's running step and its status dot blink together, and a redraw that draws a new copy never restarts the beat.
  const PULSES = new Set(['pulse', 'pulse-fill', 'sb-pulse', 'send-pulse']);
  function onePulse(ev) {
    if (!PULSES.has(ev.animationName)) return;
    for (const a of ev.target.getAnimations()) if (a.animationName === ev.animationName) a.startTime = 0;
  }
  // docs/adr/2026-12-17-1910-every-live-status-ends-with-its-duration.md
  // How long a live status has been going: "(3m)", "(1h 5m)", "(2h)", "(1d 2h)", and nothing under a minute (or for a
  // host clock ahead of this device's) or with no start. Only withCount calls it
  // (board/live-status.test.mjs). It lives here since this file is on every page that draws a status, and in the hub's
  // vm context.
  const liveFor = (since, now = Date.now()) => {
    if (!since) return '';
    const m = Math.floor((now - new Date(since).getTime()) / 60000);
    if (m < 1) return '';
    if (m < 60) return `(${m}m)`;
    const h = Math.floor(m / 60);
    if (h < 24) return `(${h}h${m % 60 ? ` ${m % 60}m` : ''})`;
    return `(${Math.floor(h / 24)}d${h % 24 ? ` ${h % 24}h` : ''})`;
  };
  // The one way a live status line ends with its age: its words and the time it started, as "thinking… (5m)".
  const withCount = (words, since, now) => [words, liveFor(since, now)].filter(Boolean).join(' ');
  // A live status line as an element that keeps its own count: it holds the time it counts from (data-since) and its
  // words (data-word), plain text that is escaped here, and recount words it again each half-minute, so a redraw is no
  // part of the count. dot: the HTML before the words, the working dot unless the caller names another or '', which a
  // recount keeps; words naming a task go through ui-links.js countedText.
  const counted = (cls, words, since, dot = globalThis.BoardUI.iconText('pulse', 'current', ''), now = undefined) => `<span${cls ? ` class="${cls}"` : ''}`
    + `${since ? ` data-since="${esc(since)}" data-word="${esc(words)}"` : ''}>${dot}${esc(withCount(words, since, now))}</span>`;
  // docs/adr/2026-12-24-0800-sending-and-waiting-take-the-waking-up-dot.md
  // Words for something on its way, as sending… or waiting…: grey, the dot pulsing before them.
  const grayPulse = (words, since, cls = '') => counted(`${cls} gray-pulse`.trim(), words, since);
  // When an agent a pause holds starts, on its run's row and its task's live line; held: {until: ISO or null}.
  const startsWords = ({ until }) => `starts ${until ? `at ${globalThis.BoardUI.time(until)}` : 'when the pause ends'}`;
  // docs/adr/2026-12-22-1130-waking-up-is-the-phase-before-thinking.md
  // The wait the orchestrator wakes for, on a message, a New entry, a board's question or a card.
  const wakingUp = (since, cls = '') => grayPulse('waking up', since, cls);
  // [A failed send retries by itself, and an X takes it back](../../docs/adr/2026-12-26-1045-a-failed-send-retries-by-itself-and-an-x-takes-it-back.md)
  // What a send the board doesn't have yet reads: sending until a try fails, retrying from then on, in red, or refused
  // with why. back: its X was tapped, so it reads undoing until the board says it is gone. The X shows from the first try
  // that failed, titled dismiss. A tap's line has no word of its own, since its icon pulses (tapMark).
  // s: {sendId, state: sending | retrying | refused, back?, why?} (app-sends.js stateOf), and pair on each half of a
  // message and its action's line (app-threads.js), whose one X is beside both (pairUp).
  const SEND_WORDS = {
    message: { sending: 'sending…', retrying: 'retrying…', undoing: 'deleting…', dismiss: 'Dismiss, its text back in the box' },
    tap: { sending: '', retrying: '', undoing: 'undoing…', dismiss: 'Dismiss, undoing it' },
    deletion: { sending: 'deleting…', retrying: 'deleting…', undoing: 'undoing…', dismiss: 'Dismiss, the task stays' },
    start: { sending: '', retrying: 'retrying…', undoing: 'undoing…', dismiss: 'Dismiss, the task stays' },
  };
  const TRY_NOW = 'Not sent, retrying. Tap to try now';
  const tryButton = (sendId, cls, html) => `<button type="button" class="${cls}" data-try="${esc(sendId)}" aria-label="${TRY_NOW}" title="${TRY_NOW}">${html}</button>`;
  function sendState({ sendId, state, back, why, pair }, what = 'message') {
    const words = SEND_WORDS[what];
    const own = (title) => (pair ? '' : dismissSend(sendId, title));
    // A refusal records neither half of a pair, so the line says why and the message only that it didn't go.
    if (state === 'refused') return `<span class="not-sent">${pair === 'message' ? 'not sent' : `refused: ${esc(why)}`}</span>${own(words.dismiss)}`;
    const word = back ? words.undoing : words[state];
    if (state === 'sending') return word && grayPulse(word);
    const red = word && tryButton(sendId, 'not-sent', `${globalThis.BoardUI.iconText('pulse', 'red', '')}${word}`);
    return `${red}${back ? '' : own(words.dismiss)}`;
  }
  // [A send waiting behind a failed one reads retrying](../../docs/adr/2026-12-30-2325-a-send-behind-a-failed-one-reads-retrying.md)
  // The drawn lines, html, with each message and its action's line wrapped in one bracket, whose X takes both back once
  // a try has failed. undo: what the action's button reads.
  function pairUp(lines, html) {
    const end = ({ sendId, state, back, undo }) => (state === 'sending' || back ? '' : dismissSend(sendId, `Dismiss both: the text back in the box, ${undo} undone`));
    return html.map((drawn, i) => (lines[i].pair === 'message' && lines[i + 1]?.pair === 'line' ? `<div class="pair">${drawn}`
      : lines[i].pair === 'line' && lines[i - 1]?.pair === 'message' ? `${drawn}<div class="pair-end">${end(lines[i])}</div></div>` : drawn));
  }
  const dismissSend = (sendId, title) => `<button type="button" class="ghost icon send-x" data-unsend="${esc(sendId)}" aria-label="Dismiss" title="${esc(title)}">${globalThis.BoardUI.DISMISS}</button>`;
  // A tap's icon while the board doesn't have it: it pulses in its own colour, and in red while retrying, when a tap on it
  // tries at once. icon: ui.js statusMark's.
  const tapMark = ({ sendId, state }, icon) => (state === 'sending' ? `<span class="saving" role="img" aria-label="Sending">${icon}</span>`
    : state === 'retrying' ? tryButton(sendId, 'saving retrying', icon) : icon);
  // [A tap moves its task at once and pulses until it's saved](../../docs/adr/2026-12-26-1130-a-tap-moves-its-task-at-once-and-pulses-until-its-saved.md)
  // What a tap made or changed on a card while the board doesn't have it (ui-snapshot.js tapped's trying): markClass is the
  // classes its element takes, which pulses (cards.css), and markAttrs what a screen reader says of it, after lead, the
  // element's own words, with the send it is about. A tap on a retrying one tries now, unless the mark flips.
  const triesNow = (mark) => mark?.state === 'retrying' && !mark.flips;
  const markClass = ({ state, off }) => `trying${state === 'retrying' ? ' retrying' : ''}${off ? ' off' : ''}`;
  function markAttrs(mark, lead = '') {
    const { sendId, state, words, flips } = mark;
    const said = [lead, `${words}: ${state === 'retrying' ? 'not sent, retrying' : 'sending'}`, flips || (triesNow(mark) && 'Tap to try now')].filter(Boolean).join('. ');
    return { 'data-send': sendId, ...(triesNow(mark) ? { 'data-try': sendId } : {}), 'aria-label': said, title: said };
  }
  const attrsHtml = (attrs) => Object.entries(attrs).map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
  // What a mark on plain text is: a button while a tap on it tries now, else one thing to read out.
  const markRole = (mark) => (triesNow(mark) ? { role: 'button', tabindex: '0' } : { role: 'img' });
  // The word on a card's footer for where the owner's messages and answers on it are (ui-snapshot.js outgoing). A red one
  // is a tap away from the send it is about (app-threads.js).
  function outgoingWord({ state, back, since }) {
    if (state === 'refused' || state === 'retrying') {
      const word = state === 'refused' ? 'refused' : `${globalThis.BoardUI.iconText('pulse', 'red', '')}${back ? 'deleting…' : 'retrying…'}`;
      return `<span class="card-not-sent" data-not-sent title="A message of yours didn’t send. Tap to see it.">${word}</span>`;
    }
    if (state === 'working') return counted('card-thinking', 'thinking…', since);
    return state === 'starting' ? wakingUp(since) : grayPulse(state === 'waiting' ? 'waiting…' : back ? 'deleting…' : 'sending…', since);
  }
  const recount = (root, now = Date.now()) => {
    for (const el of root.querySelectorAll('[data-since][data-word]')) {
      const nodes = [...el.childNodes];
      el.replaceChildren(...nodes.slice(0, nodes.findLastIndex((n) => n.nodeType === 1) + 1), withCount(el.dataset.word, el.dataset.since, now));
    }
  };
  Object.assign(globalThis.BoardUI ||= {}, { progressBar, onePulse, liveFor, withCount, counted, grayPulse, wakingUp, startsWords, sendState, dismissSend, pairUp, tapMark, triesNow, markClass, markAttrs, markRole, attrsHtml, outgoingWord, recount });
  // hub/hub.mjs runs this with no document, only to render the sidebar.
  globalThis.document?.addEventListener('animationstart', onePulse);
})();
