// [A reply quotes only past another message, and the quote goes back](../../docs/adr/2027-01-01-1410-a-reply-quotes-only-past-another-message-and-the-quote-goes-back.md)
// A tap on a reply's quote (ui-threads.js) goes to the message it quotes, which flashes in its own colour (threads.css
// msg-flash), behind Show more or not, and "Back to the reply" returns. Needs app-core.js, app-snapshot.js and
// app-threads.js.
/** @type {any} */ (globalThis).BoardView.part((B) => {
  // threads.css msg-flash's length. A thread repaint resets a message's classes, so a flash still running is put back as
  // far into its animation as it was.
  const FLASH_MS = 2400;
  let flashing = [];
  // The reply the way back returns to, {key, line, left}, by its data-line, which stays through repaints.
  let back = null;

  const messageIn = (thread, to) => thread.querySelector(`.msg[data-event="${CSS.escape(to)}"]`);
  const lineIn = (thread, line) => thread.querySelector(`[data-line="${CSS.escape(line)}"]`);
  const threadOf = (key) => B.$(`[data-thread="${CSS.escape(key)}"]`);
  const flash = (key, selector, el) => {
    flashing = [...flashing.filter((f) => f.selector !== selector), { key, selector, at: Date.now() }];
    B.highlight(el, 0, 'msg-flash');
  };
  const fits = (el) => el.getBoundingClientRect().height < B.screen().bottom - B.screen().top - 80;
  function show(el) {
    el.style.scrollMargin = 'calc(env(safe-area-inset-top) + var(--late-h, 0px) + 8px) 0 calc(var(--app-bottom, 0px) + 64px)';
    B.scrollInto(el, { block: fits(el) ? 'center' : 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  // Whether reply is off screen once target is where show scrolls it.
  function leaves(target, reply) {
    const { top, bottom } = B.screen();
    const height = target.getBoundingClientRect().height;
    const replyTop = reply.getBoundingClientRect().top - target.getBoundingClientRect().top + (fits(target) ? top + (bottom - top - height) / 2 : top);
    return replyTop > bottom - 40 || replyTop + reply.getBoundingClientRect().height < top + 40;
  }
  function backButton(thread) {
    let button = thread.querySelector('.quote-back');
    if (!button) {
      button = document.createElement('button');
      Object.assign(button, { type: 'button', className: 'quote-back', textContent: '↓ Back to the reply', hidden: true });
      thread.append(button);
    }
    return button;
  }
  function hideBack() {
    const thread = back && threadOf(back.key);
    back = null;
    if (thread) backButton(thread).hidden = true;
  }

  // → find(thread)'s line, each tap of Show more drawing older messages until it is there or none is hidden.
  function reveal(thread, find) {
    while (!find(thread) && thread.querySelector('[data-thread-more]')) B.showMore(thread.dataset.thread);
    return find(thread);
  }

  function jump(quote) {
    const thread = quote.closest('[data-thread]');
    const key = thread.dataset.thread;
    const line = quote.closest('[data-line]').dataset.line;
    const { to } = quote.dataset;
    const target = reveal(thread, (t) => messageIn(t, to));
    if (!target) return;
    const reply = lineIn(thread, line);
    const offered = leaves(target, reply);
    hideBack();
    const button = backButton(thread);
    button.hidden = !offered;
    const { left, width } = thread.getBoundingClientRect();
    button.style.left = `${left + width / 2}px`;
    if (offered) back = { key, line, left: false };
    show(target);
    flash(key, `.msg[data-event="${CSS.escape(to)}"]`, target);
  }
  function goBack() {
    const { key, line } = back;
    // A task closed and opened again may draw the reply behind Show more.
    const reply = reveal(threadOf(key), (t) => lineIn(t, line));
    hideBack();
    if (!reply) return;
    show(reply);
    flash(key, `[data-line="${CSS.escape(line)}"]`, reply);
  }

  B.on(B.root, 'click', (ev) => {
    if (ev.target.closest('.quote-back')) { if (back) goBack(); return; }
    // A link in a quote opens, and words picked out of one stay picked.
    if (ev.target.closest('a')) return;
    const quote = ev.target.closest('.quote[data-to]');
    if (quote && !String(getSelection())) jump(quote);
  });
  B.on(B.root, 'keydown', (ev) => {
    if ((ev.key !== 'Enter' && ev.key !== ' ') || !ev.target.matches?.('.quote[data-to]')) return;
    ev.preventDefault();
    jump(ev.target);
  });
  // The way back goes once the reply, having left the screen, is on it again.
  B.on(window, 'scroll', () => {
    const thread = back && threadOf(back.key);
    const reply = thread && lineIn(thread, back.line);
    if (!reply) return;
    const { top, bottom } = B.screen();
    const r = reply.getBoundingClientRect();
    if (Math.min(r.bottom, bottom) - Math.max(r.top, top) <= 40) back.left = true;
    else if (back.left) hideBack();
  }, { capture: true, passive: true });

  Object.assign(B, {
    // After key's thread repaints (app-threads.js renderThread).
    signQuotes(key, thread) {
      const now = Date.now();
      flashing = flashing.filter((f) => now - f.at < FLASH_MS);
      for (const f of flashing) {
        const el = f.key === key && thread.querySelector(f.selector);
        if (el) B.highlight(el, now - f.at, 'msg-flash');
      }
    },
  });
});
