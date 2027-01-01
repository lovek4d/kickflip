// What a prototype's file gets, on the stage board/server.mjs serves from prototype-stage.html for each topic recorded
// with board.mjs prototype add (docs/adr/2026-11-01-1448-the-board-serves-every-prototype-from-one-template.md). The
// viewer, prototype.html, frames the stage, which runs in an opaque origin of its own (a sandbox header, no
// allow-same-origin: docs/adr/2026-11-18-0523-previews-run-in-a-sandboxed-opaque-origin.md), so an option reads and sends
// nothing as the board: no cookies, no localStorage, no same-origin fetch, no reach into the page around it. The file,
// public/prototypes/<topic>/design.js, is a module that draws every option as one page
// ([A prototype's options are one page](../../docs/adr/2026-12-31-2340-a-prototypes-options-are-one-page.md)):
//   export function render(stage, kit) { stage.innerHTML = '…'; kit.onOption((key) => {…}); }
// render runs once, when the stage's frame has a size, and may be async. A switch sets data-option on the stage and calls
// each onOption function, which changes in place only what differs, so everything else keeps its state. A prototype
// recorded before that has a file per option, <KEY>.js, whose render(stage, kit) runs on every switch to it with a fresh, empty stage and may return a
// cleanup; the listeners on document or window and the timers of such a file end on the next switch.
// The stage contains its layout and paint, and the stage is a frame, so nothing in it, position: fixed included, can
// cover the viewer's bar or its ✕.
//   kit.onOption(fn)                    calls fn(key) at once with the option that shows, then at each switch
//   kit.toast(text)                     the page's toast
//   kit.on(target, type, fn, opts)      a listener, which ends with the option in a file per option
//   kit.esc                             HTML escaping
// The stage starts as a plain page, with no styles
// ([A new prototype starts as a plain page](../../docs/adr/2026-12-31-1840-a-new-prototype-starts-as-a-plain-page.md)). A
// prototype recorded with prototype add --board-scripts has every stylesheet and script app.html does, in its order, so
// BoardUI and HubUI, with every real renderer, are globals, and prototype-stage.html undoes the board's width-gated hides
// (.board-pane, .key-hint). A link in the stage never navigates and a form never submits: each toasts unless the option's own handler shows a toast. Interactions must work on a tap: a phone has no hover.
// At phone width (under 600px) the page caps every box in the stage to the stage's width and stacks an option's side-by-side
// panels in one column, whether they sit in a grid, a flex row (wrapping or not) or inline-block (phoneFit below).
// A frame laid out wider than the phone (a 720px or desktop mock) keeps its own layout and scrolls sideways in its box.
// Fields there take the size of the text around them, and with the board's look 16px at any width, so iOS Safari doesn't zoom when one gets focus.
(function () {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const wait = globalThis.setTimeout.bind(globalThis);
  const unwait = globalThis.clearTimeout.bind(globalThis);

  // Phone width: the page caps the option's boxes to the stage (prototype.html). Panels the option puts side by side get
  // data-stack, which CSS stacks in one column, and a frame the option gives a width of 600px or more (a 720px or desktop
  // mock) gets data-wide, with its parent data-scroll, so the frame keeps its layout and scrolls sideways in its box.
  const PHONE = '(max-width: 599px)';
  const WIDE = 600;
  const px = (v) => (/^[\d.]+px$/.test(v) ? parseFloat(v) : 0);
  const rulesOf = (list) => [...list].flatMap((r) => (r.selectorText ? [r] : r.cssRules && !(r.media && !matchMedia(r.media.mediaText).matches) ? rulesOf(r.cssRules) : []));
  // The rules that give a box WIDE or more: the option's own and the stage's. The app's stylesheets are never read: linked,
  // they are another origin's, and written into a kept prototype's page (ui-prototype.js) they carry data-app.
  const isWide = (r) => Math.max(px(r.style.width), px(r.style.minWidth)) >= WIDE;
  const styleRules = () => [...document.styleSheets].flatMap((sheet) => {
    if (/** @type {HTMLElement | null} */ (sheet.ownerNode)?.dataset.app !== undefined) return [];
    try { return rulesOf(sheet.cssRules).filter(isWide); } catch { return []; }
  });
  const declaredWidth =(el, rules) => Math.max(px(el.style.width), px(el.style.minWidth), ...rules.filter((r) => el.matches(r.selectorText)).map((r) => Math.max(px(r.style.width), px(r.style.minWidth))));
  const sideBySide = (a, b) => a.right <= b.left + 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 40;
  const isPanel = (el) => el.offsetWidth >= 120 && el.offsetHeight >= 80 && getComputedStyle(el).position !== 'absolute';
  function phoneFit(stage) {
    stage.querySelectorAll('[data-wide], [data-scroll], [data-stack]').forEach((el) => { delete el.dataset.wide; delete el.dataset.scroll; delete el.dataset.stack; });
    if (!matchMedia(PHONE).matches) return;
    const rules = styleRules();
    for (const el of stage.querySelectorAll('*')) {
      if (declaredWidth(el, rules) < WIDE || el.parentElement.closest('[data-wide]')) continue;
      el.dataset.wide = '';
      el.parentElement.dataset.scroll = '';
    }
    const walk = (el) => {
      const rects = [...el.children].filter(isPanel).map((c) => c.getBoundingClientRect());
      if (rects.some((a, i) => rects.some((b, j) => i < j && sideBySide(a, b)))) { el.dataset.stack = ''; return; }
      [...el.children].filter((c) => !('wide' in c.dataset)).forEach(walk);
    };
    walk(stage);
  }
  // phoneFit takes its marks off to measure, which can move a box's scroll or the page's, so each goes back after.
  function fitInPlace(stage) {
    const boxes = matchMedia(PHONE).matches ? [...stage.querySelectorAll('*')].filter((el) => el.scrollTop || el.scrollLeft).map((el) => ({ el, at: [el.scrollTop, el.scrollLeft] })) : [];
    const y = window.scrollY;
    phoneFit(stage);
    for (const { el, at } of boxes) scrollBox(el, at);
    scrollPage(y);
  }
  // Fits the stage now and as it changes. → fits it at once, for a change of looks alone, which nothing else notices.
  function fitPhone(stage, ends) {
    let queued = false;
    const observer = new MutationObserver(() => queue());
    const run = () => { queued = false; observer.disconnect(); fitInPlace(stage); observer.observe(stage, { childList: true, subtree: true }); };
    const queue = () => { if (!queued) { queued = true; requestAnimationFrame(run); } };
    const mq = matchMedia(PHONE);
    mq.addEventListener('change', queue);
    ends.push(() => { observer.disconnect(); mq.removeEventListener('change', queue); });
    run();
    return run;
  }

  let toasted = 0;
  function toast(text) {
    const el = document.getElementById('protoToast');
    if (!el) return;
    toasted++;
    el.textContent = text;
    el.hidden = false;
    unwait(toast.t);
    toast.t = wait(() => { el.hidden = true; }, 2600);
  }

  // What an option leaves behind: listeners on document and window, and timers, recorded while it shows.
  const ends = [];
  let live = false;
  const nativeAdd = EventTarget.prototype.addEventListener;
  const nativeRemove = EventTarget.prototype.removeEventListener;
  for (const target of [window, document]) {
    Object.defineProperty(target, 'addEventListener', { configurable: true, value(type, fn, opts) {
      const self = this ?? window;
      nativeAdd.call(self, type, fn, opts);
      if (live) ends.push(() => nativeRemove.call(self, type, fn, opts));
    } });
  }
  for (const [set, clear] of [['setTimeout', 'clearTimeout'], ['setInterval', 'clearInterval']]) {
    const native = window[set].bind(window);
    const nativeClear = window[clear].bind(window);
    window[set] = (...args) => { const id = native(...args); if (live) ends.push(() => nativeClear(id)); return id; };
  }
  const on = (target, type, fn, opts) => { nativeAdd.call(target, type, fn, opts); ends.push(() => nativeRemove.call(target, type, fn, opts)); };

  // prototype-kit-old.js, on the stage of a prototype from before, adds what the kit had then.
  const kit = { toast, on, esc, ...globalThis.OldPrototypeKit };
  // Resolves once the first option has drawn, or failed to: the render check reads the stage then (render-check.mjs).
  let firstDrawn;
  const drawn = new Promise((resolve) => { firstDrawn = resolve; });

  // [element, place] for each element in stage, its place the tag and class of it and each ancestor up to the stage, with
  // a count telling apart boxes that share one, so an option drawn again finds the same box.
  function placesIn(stage) {
    const seen = new Map();
    return [...stage.querySelectorAll('*')].map((el) => {
      let path = '';
      for (let at = el; at && at !== stage; at = at.parentElement) path = `${at.tagName}.${at.className}/${path}`;
      const n = seen.get(path) || 0;
      seen.set(path, n + 1);
      return [el, `${path}#${n}`];
    });
  }
  // place → [scrollTop, scrollLeft] of each box in stage scrolled away from its start.
  const scrolledBoxes = (stage) => new Map(placesIn(stage).filter(([el]) => el.scrollTop || el.scrollLeft).map(([el, place]) => [place, [el.scrollTop, el.scrollLeft]]));

  // Each scrolls only from another place, since setting a scroll ends a smooth one under way.
  function scrollBox(el, [top, left]) {
    if (el.scrollTop !== top) el.scrollTop = top;
    if (el.scrollLeft !== left) el.scrollLeft = left;
  }
  const scrollPage = (y) => { if (window.scrollY !== y) window.scrollTo(0, y); };

  // Runs fn once the page has painted what it holds now.
  const afterPaint = (fn) => requestAnimationFrame(() => wait(fn));

  // The viewer (prototype.html): the switcher's pill over the stage's frame, which joins the page once the pill has
  // painted, loads at the option shown by then and is sent each switch after, {kickflip: 'prototype', option}. The stage
  // sends back a pull down at its top, {kickflip: 'pull'} (pull-relay.js), which the viewer passes on to the sheet framing
  // it.
  function start(data) {
    const stage = document.getElementById('stage');
    const frame = document.createElement('iframe');
    frame.className = 'kit-frame';
    frame.title = data.title;
    frame.setAttribute('sandbox', 'allow-scripts');
    globalThis.BoardUI.showOnLoad(frame);
    let at = null;
    const post = () => frame.contentWindow?.postMessage({ kickflip: 'prototype', option: at }, '*');
    nativeAdd.call(frame, 'load', post);
    nativeAdd.call(window, 'message', (e) => {
      if (e.source === frame.contentWindow && e.data?.kickflip === 'pull' && parent !== window) parent.postMessage(e.data, '*');
    });
    const prototypeOptions = Object.fromEntries(data.options.map((o) => [o.key, o.label]));
    PrototypeSwitcher.mount({ prototypeOptions, initial: data.options[0].key, demo: `prototype-${data.topic}.demo`, render(key) {
      at = key;
      document.documentElement.dataset.option = key;
      if (frame.isConnected) post();
    } });
    afterPaint(() => {
      const kept = globalThis.PrototypeSwitcher.keptPage();
      if (kept) frame.srcdoc = kept.stage(at);
      else {
        const url = new URL(`prototype-${data.topic}.stage.html`, location.href);
        url.searchParams.set('variant', at);
        frame.src = url.href;
      }
      stage.replaceChildren(frame);
    });
  }

  // The stage (prototype-stage.html): draws the option data names, a kept prototype's (ui-prototype.js), or the URL's, then
  // each option the viewer framing it sends. data.design says that one file draws them all. A demo is the stage as a page of its own, so it shows its URL's alone.
  function stage(data) {
    const keys = data.options.map((o) => o.key);
    let cleanup = null;
    let shown = 0;
    let current = null;

    // In capture, so no handler of the option's sees a link or form go anywhere.
    const inStage = (e, sel) => e.target.closest?.(`#stage ${sel}`);
    let pending = null;
    nativeAdd.call(document, 'click', (e) => {
      const a = inStage(e, 'a[href]');
      const inert = inStage(e, '[data-kit-inert]');
      if (!a && !inert) return;
      if (a) e.preventDefault();
      pending = { e, n: toasted, text: a ? `Prototype: this link opens ${a.getAttribute('href')}` : 'Prototype: nothing happens here.' };
    }, true);
    nativeAdd.call(document, 'submit', (e) => {
      if (!inStage(e, 'form')) return;
      e.preventDefault();
      pending = { e, n: toasted, text: 'Prototype: nothing is sent.' };
    }, true);
    for (const type of ['click', 'submit']) {
      nativeAdd.call(window, type, (e) => { if (pending?.e === e && pending.n === toasted) toast(pending.text); pending = null; });
    }

    // A frame can run its page before the page around it has laid it out, 0 by 0, where an option that measures or scrolls
    // as it draws finds nothing, so each draws once the window has a size and a layout. A ResizeObserver reports after the
    // layout; a frame can get its size with no resize event.
    // docs/adr/2027-01-01-0510-a-prototype-is-drawn-once-its-frame-has-a-size.md
    const sized = new Promise((resolve) => {
      const observer = new ResizeObserver(() => {
        if (!window.innerWidth || !window.innerHeight) return;
        observer.disconnect();
        resolve(undefined);
      });
      observer.observe(document.documentElement);
    });

    const missing = (el, words) => { el.innerHTML = `<p class="kit-missing">${esc(words)}</p>`; };

    // The one page of every option: drawn by the first call, and switched in place by each after it.
    const onSwitch = [];
    const designKit = { ...kit, onOption(fn) { onSwitch.push(fn); fn(current); } };
    let design = null;
    let fit = null;
    async function drawDesign(el, { src, file }) {
      if (!src) missing(el, `This prototype has no file yet: write public/${file}, exporting render(stage, kit).`);
      else {
        try {
          const mod = await import(new URL(src, location.href).href);
          await sized;
          await mod.render(el, designKit);
        } catch (err) {
          console.error(err);
          missing(el, `This prototype failed: ${err?.message || err}`);
        }
        fit = fitPhone(el, ends);
      }
      firstDrawn();
    }
    function switchDesign(el, key) {
      const y = window.scrollY;
      const before = new Set(el.querySelectorAll('*'));
      const scrolled = scrolledBoxes(el);
      el.dataset.option = key;
      for (const fn of onSwitch) { try { fn(key); } catch (err) { console.error(err); } }
      // A box in a part swapped for this option scrolls where the one in its place was.
      for (const [box, place] of placesIn(el)) if (!before.has(box) && scrolled.has(place)) scrollBox(box, scrolled.get(place));
      fit?.();
      scrollPage(y);
    }
    function showOption(key) {
      const el = document.getElementById('stage');
      current = key;
      document.documentElement.dataset.option = key;
      if (design) switchDesign(el, key);
      else {
        el.dataset.option = key;
        design = drawDesign(el, data.options.find((o) => o.key === key));
      }
      return design;
    }

    // An option with a file of its own, drawn anew at each switch.
    async function renderOption(key) {
      const n = ++shown;
      current = key;
      live = false;
      try { cleanup?.(); } catch (err) { console.error(err); }
      cleanup = null;
      ends.splice(0).forEach((end) => end());
      // A switch keeps the page where it is: the new stage holds the old one's height until the option has drawn, and
      // each box scrolled inside the last option scrolls where it was once the new one has drawn the same box.
      const old = document.getElementById('stage');
      const stage = old.cloneNode(false);
      const y = window.scrollY;
      const scrolled = scrolledBoxes(old);
      stage.style.minHeight = `${old.offsetHeight}px`;
      old.replaceWith(stage);
      const settle = () => {
        if (n !== shown) return;
        stage.style.minHeight = '';
        for (const [el, place] of placesIn(stage)) {
          const at = scrolled.get(place);
          if (at) [el.scrollTop, el.scrollLeft] = at;
        }
        window.scrollTo(0, y);
      };
      document.documentElement.dataset.option = key;
      const option = data.options.find((o) => o.key === key);
      if (!option.src) {
        missing(stage, `Option ${key} has no file yet: write public/${option.file}, exporting render(stage, kit).`);
        settle();
        firstDrawn();
        return;
      }
      live = true;
      try {
        const mod = await import(new URL(option.src, location.href).href);
        await sized;
        if (n !== shown) return;
        const out = await mod.render(stage, kit);
        if (n === shown) cleanup = typeof out === 'function' ? out : null;
        else if (typeof out === 'function') out();
      } catch (err) {
        console.error(err);
        if (n === shown) missing(stage, `Option ${key} failed: ${err?.message || err}`);
      }
      fitPhone(stage, ends);
      settle();
      firstDrawn();
    }

    const render = data.design ? showOption : renderOption;
    // The render check switches by it (board/render-check.mjs).
    globalThis.PrototypeKit.show = render;
    nativeAdd.call(window, 'message', (e) => {
      if (e.source !== parent || e.data?.kickflip !== 'prototype' || !keys.includes(e.data.option) || e.data.option === current) return;
      render(e.data.option);
    });
    if (parent !== window) pullRelay(document, (message) => parent.postMessage(message, '*'));
    render(PrototypeSwitcher.startOption(keys, data.option ?? new URLSearchParams(location.search).get('variant'), keys[0]));
    return { render };
  }

  globalThis.PrototypeKit = { ...kit, start, stage, drawn };
})();
