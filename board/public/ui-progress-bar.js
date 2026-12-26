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
  const PULSES = new Set(['pulse', 'pulse-fill', 'sb-pulse', 'reader-pulse']);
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
  // docs/adr/2026-12-22-1130-waking-up-is-the-phase-before-thinking.md
  // The wait the orchestrator wakes for, on a message, a New entry, a board's question or a card.
  const wakingUp = (since, cls = '') => grayPulse('waking up', since, cls);
  const recount = (root, now = Date.now()) => {
    for (const el of root.querySelectorAll('[data-since][data-word]')) {
      const nodes = [...el.childNodes];
      el.replaceChildren(...nodes.slice(0, nodes.findLastIndex((n) => n.nodeType === 1) + 1), withCount(el.dataset.word, el.dataset.since, now));
    }
  };
  Object.assign(globalThis.BoardUI ||= {}, { progressBar, onePulse, liveFor, withCount, counted, grayPulse, wakingUp, recount });
  // hub/hub.mjs runs this with no document, only to render the sidebar.
  globalThis.document?.addEventListener('animationstart', onePulse);
})();
