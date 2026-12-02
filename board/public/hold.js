// Press and hold (docs/adr/2026-12-02-0436-one-press-and-hold-module.md), for an action a tap must not set off: the
// thread's script Run card (app-threads.js), the Host load sheet's orphan Stop (sidebar.js) and Board Settings' Close
// board (view-settings.js).
// BoardHold.attach(root, {selector, words, fire, ask, toast}) → off(), which removes every listener it added.
// A button under root matching selector runs fire(button) only after a press of HOLD_MS: the main pointer held down on
// it, or Space or Enter held while it has focus. Meanwhile it carries the class holding and --hold-ms, which its
// .hold-fill grows by (style.css). Letting go sooner, or the pointer leaving the button, runs nothing and toasts words.
// A click no pointer or key made, as assistive tech sends since it can't hold, runs fire only once ask(button) resolves
// true. The long-press menu stays shut on the button.
(function () {
  const HOLD_MS = 900;
  const KEYS = new Set([' ', 'Enter']);

  function attach(root, { selector, words, fire, ask, toast }) {
    let holding = null;
    const offs = [];
    const on = (target, type, fn) => {
      target.addEventListener(type, fn);
      offs.push(() => target.removeEventListener(type, fn));
    };
    const target = (ev) => {
      const button = ev.target.closest?.(selector);
      return button && root.contains(button) && !button.disabled ? button : null;
    };
    // Ends the hold; early is a let-go before it ran, which says how to run it.
    const end = (early) => {
      if (!holding) return;
      clearTimeout(holding.timer);
      holding.button.classList.remove('holding');
      holding = null;
      if (early) toast(words);
    };
    const start = (button) => {
      end(false);
      button.style.setProperty('--hold-ms', `${HOLD_MS}ms`);
      button.classList.add('holding');
      holding = { button, timer: setTimeout(() => { end(false); fire(button); }, HOLD_MS) };
    };
    on(root, 'pointerdown', (ev) => {
      const button = target(ev);
      if (!button || ev.button !== 0) return;
      ev.preventDefault();
      start(button);
    });
    for (const type of ['pointerup', 'pointercancel']) on(document, type, () => end(true));
    on(root, 'pointerout', (ev) => { if (holding && ev.target.closest?.(selector) === holding.button && !holding.button.contains(ev.relatedTarget)) end(true); });
    on(root, 'contextmenu', (ev) => { if (target(ev)) ev.preventDefault(); });
    // Space and Enter would click the button; held, they hold it instead.
    on(root, 'keydown', (ev) => {
      const button = KEYS.has(ev.key) && target(ev);
      if (!button) return;
      ev.preventDefault();
      if (!ev.repeat && !holding) start(button);
    });
    on(document, 'keyup', (ev) => {
      if (!KEYS.has(ev.key)) return;
      if (target(ev)) ev.preventDefault();
      end(true);
    });
    on(root, 'click', async (ev) => {
      const button = target(ev);
      if (button && ev.detail === 0 && await ask(button)) fire(button);
    });
    return () => { end(false); for (const off of offs.splice(0)) off(); };
  }

  globalThis.BoardHold = { HOLD_MS, attach };
})();
