// [The page records its jumps, slow taps and freezes](../../docs/adr/2026-12-18-2245-the-page-records-its-jumps-slow-taps-and-freezes.md)
// What feels janky on the owner's devices, kept as events: a jump (the page or a part of it scrolls by itself), a slow
// tap, a freeze and a stuck page. start({page}), which the shell calls once, begins recording; page() → the kind of page
// showing. stuck(size, more) records what shell.js found wrong on coming back, once recording. take() → the next events
// to send, which shell.js puts in its presence beat, and giveBack(events) returns the ones a failed beat didn't deliver.
// What is left goes as the page hides. A stuck page alone is sent at once. An event holds no text from the page and no
// address: hub/jank.mjs names its fields and keeps it.
(function () {
  // An event is kept from these sizes on.
  const LIMITS = {
    // px. More than a title row or a settling layout moves, and less than a header sliding off screen.
    jump: 100,
    // ms from the tap to the screen changing. Above 200 the browsers' own measure stops calling a page responsive.
    tap: 200,
    // ms with no new frame. Browsers call a frame long at 50; at 300 a pause is plain to see, and a normal day has few.
    freeze: 300,
  };
  // How long, in ms, one thing explains what comes after it.
  const SPAN = {
    // Momentum and smooth scrolling go on while one scroll event follows another within this, a freeze's gap included.
    carry: 500,
    // A flick's first scroll event comes within this of the first frame after the finger lifts.
    flick: 100,
    // A key, the keyboard opening, a resize or going back scrolls the page within this.
    settle: 1000,
    // A reload's old scroll position comes back within this of the load.
    restore: 5000,
    // A sheet slides in or out within this.
    sheet: 400,
    // Scroll events this close together are one jump, there and back included.
    join: 500,
    // Frames are watched this long past the last touch, scroll or sheet, so the work a tap starts is seen.
    watch: 200,
  };
  // px a finger or mouse moves before it drags; under it, it taps.
  const SLOP = 8;
  // The most events the page holds and the most one request carries, under the hub's 16 KB body. Past the first the
  // oldest goes, such as after a day out of the hub's reach.
  const HELD = 200;
  const BATCH = 40;
  const FIELD = 'textarea, input, select, [contenteditable]';

  let events = [];
  const take = () => events.splice(0, BATCH);
  const giveBack = (list) => { events = [...list, ...events].slice(-HELD); };
  // Set by start(), which alone knows what an event holds.
  let recordStuck = null;
  const stuck = (size, more) => recordStuck?.(size, more);

  function deviceKind() {
    const agent = navigator.userAgent;
    // An iPad's browser says it is a Mac, which has no touch screen.
    if (/Macintosh/.test(agent)) return navigator.maxTouchPoints > 1 ? 'iPad' : 'Mac';
    return ['iPhone', 'iPad', 'Android', 'Windows', 'Linux'].find((kind) => agent.includes(kind)) ?? 'other';
  }

  function start({ page }) {
    const device = deviceKind();
    const build = document.documentElement.dataset.build;
    const viewport = window.visualViewport;
    const root = document.scrollingElement;
    const now = () => performance.now();

    let sheetUntil = 0;
    // When the last finger or mouse button went down, and whether a press, wheel or key came since the load.
    let touchedAt = null;
    let used = false;
    // When the page last went out of sight or came back.
    let hiddenAt = -1;
    // Keeps an event that began at began, with what was going on then, and returns it.
    function keep(kind, size, began, more = {}) {
      const { BoardUI } = /** @type {any} */ (globalThis);
      const sheet = BoardUI.openSheets().at(-1);
      const event = {
        kind, size: Math.round(size), at: new Date(Date.now() - (now() - began)).toISOString(), page: page(), device, build,
        ...(sheet ? { sheet: sheet.id || 'sheet' } : {}),
        ...(innerHeight - viewport.height > SLOP * 10 ? { keyboard: true } : {}),
        ...(began <= sheetUntil ? { sheetMoving: true } : {}),
        ...(document.hasFocus() ? {} : { unfocused: true }),
        ...(touchedAt !== null && touchedAt <= began ? { sinceTouch: Math.round(began - touchedAt) } : {}),
        ...more,
      };
      events = [...events, event].slice(-HELD);
      return event;
    }
    // Whether the page was hidden during an event, which makes its length the time away.
    const wasAway = (began, ms) => began <= hiddenAt && hiddenAt <= began + ms;

    // The owner may close the app to clear a stuck page, which loses what it holds, so this one goes now.
    recordStuck = (size, more) => {
      const event = keep('stuck', size, now(), more);
      events = events.filter((held) => held !== event);
      fetch('/_hub/jank', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jank: [event] }), keepalive: true })
        .then((r) => { if (!r.ok) giveBack([event]); }, () => giveBack([event]));
    };

    // ---------- freezes ----------
    // A browser with Long Animation Frames reports each long frame and the script behind it. Any other needs its frames
    // watched, only while a finger is down, the page scrolls or a sheet moves: an idle page asks for no frame.
    const types = PerformanceObserver.supportedEntryTypes;
    const reportsFrames = types.includes('long-animation-frame');
    let watchUntil = 0;
    let frame = 0;
    let frameAt = 0;
    function onFrame() {
      const at = now();
      if (at - frameAt >= LIMITS.freeze) keep('freeze', at - frameAt, frameAt);
      frameAt = at;
      frame = at <= watchUntil ? requestAnimationFrame(onFrame) : 0;
    }
    function watch(until) {
      if (reportsFrames || document.hidden) return;
      watchUntil = Math.max(watchUntil, until);
      if (frame) return;
      frameAt = now();
      frame = requestAnimationFrame(onFrame);
    }
    // The script that ran longest in a long frame, when it is one of the app's own: its file and function, never the
    // page's address, which a script in the page itself is named by. Each of the app's bundles lists where its files start
    // (hub/bundle.mjs joined).
    function causeOf(scripts) {
      const [longest] = [...scripts].sort((a, b) => b.duration - a.duration);
      const loaded = /\/_hub\/app\/([\w-]+\.js)/.exec(longest?.sourceURL ?? '')?.[1];
      const file = loaded?.startsWith('bundle') ? globalThis.AppFiles[loaded].findLast(([, start]) => start <= longest.sourceCharPosition)?.[0] : loaded;
      return file ? { cause: { file, fn: longest.sourceFunctionName, ms: Math.round(longest.duration) } } : {};
    }
    if (reportsFrames) {
      new PerformanceObserver((list) => {
        for (const entry of /** @type {any[]} */ (list.getEntries())) {
          if (entry.duration >= LIMITS.freeze && !wasAway(entry.startTime, entry.duration)) keep('freeze', entry.duration, entry.startTime, causeOf(entry.scripts));
        }
      }).observe({ type: 'long-animation-frame' });
    }

    // ---------- slow taps ----------
    // One tap is several entries (pointerdown, pointerup, click) with one interactionId: it counts once, at its longest.
    if (types.includes('event')) {
      let last = { id: 0, event: null };
      new PerformanceObserver((list) => {
        for (const entry of /** @type {any[]} */ (list.getEntries())) {
          if (!entry.interactionId || !['pointerdown', 'pointerup', 'click'].includes(entry.name)) continue;
          if (entry.duration < LIMITS.tap || wasAway(entry.startTime, entry.duration)) continue;
          if (entry.interactionId === last.id) last.event.size = Math.max(last.event.size, Math.round(entry.duration));
          else last = { id: entry.interactionId, event: keep('tap', entry.duration, entry.startTime) };
        }
      }).observe(/** @type {any} */ ({ type: 'event', durationThreshold: LIMITS.tap }));
    }

    // ---------- jumps ----------
    // Each scroller's last place that something explains, so a scroll event anywhere else is a jump. One not here yet
    // was at its top.
    const places = new WeakMap();
    const placeOf = (el) => ({ top: el.scrollTop, height: el.scrollHeight });
    const settleAt = (el) => { places.set(el, placeOf(el)); };
    settleAt(root);

    // The drag, wheel or momentum scrolling now: path holds the scrollers it can move, until when it explains their
    // scrolls, and scrolled whether it has moved one.
    let gesture = null;
    // Until when any scroll is explained: after a key, the keyboard, a resize, going back or a smooth scroll of ours.
    let settling = 0;
    const settle = () => { settling = now() + SPAN.settle; };
    const pathOf = (ev) => new Set(ev.composedPath().map((node) => (node === document ? root : node)));

    function explained(el, at) {
      if (gesture && at <= gesture.until && gesture.path.has(el)) {
        gesture.scrolled = true;
        gesture.until = Math.max(gesture.until, at + SPAN.carry);
        return true;
      }
      if (at <= settling) return true;
      // A reload puts the old place back once the page is long enough.
      if (el === root && !used && at < SPAN.restore && history.scrollRestoration === 'auto') return true;
      // A sheet's own parts go back to their top as it opens.
      if (at <= sheetUntil && el.closest('dialog')) return true;
      // Find on a page takes a desktop page's focus while it moves the page.
      return !document.hasFocus() && matchMedia('(hover: hover) and (pointer: fine)').matches;
    }

    // The jump under way: {el, from, at, event}, event once it is past the limit.
    let jump = null;
    // Looks at where el is now, and keeps a jump when it moved there with nothing to explain it.
    function look(el) {
      const at = now();
      const place = placeOf(el);
      const was = places.get(el) ?? { top: 0, height: place.height };
      places.set(el, place);
      if (place.top === was.top) return;
      if (explained(el, at)) { jump = null; return; }
      const grown = place.height - was.height;
      // Chrome moves the scroll by what was added or taken above, so the reader sees nothing move.
      if (grown && Math.abs(place.top - was.top - grown) <= 2) return;
      // The page got shorter than where it was scrolled to.
      const end = place.height - el.clientHeight;
      if (was.top > end && place.top >= end - 1) return;
      if (jump?.el !== el || at - jump.at > SPAN.join) jump = { el, from: was.top, at, event: null };
      jump.at = at;
      const size = Math.round(Math.abs(place.top - jump.from));
      if (jump.event) jump.event.size = Math.max(jump.event.size, size);
      else if (size >= LIMITS.jump) jump.event = keep('jump', size, at, { moved: el === root ? 'page' : el.closest('dialog') ? 'sheet' : 'part' });
    }

    // A scroll the page's own code makes goes through one of these calls, each of which moves the scrollers before it
    // returns: their new places are explained there, so a scroll after it to anywhere else still counts. Each is looked
    // at before the call too, since a jump just made has sent no scroll event yet.
    function ours(scrollers, call) {
      scrollers.forEach(look);
      const result = call();
      scrollers.forEach(settleAt);
      return result;
    }
    function upFrom(el) {
      const up = [];
      for (let at = el; at; at = at.parentElement) up.push(at);
      return up;
    }
    function wrap(owner, name, scrollersOf) {
      const call = owner[name];
      owner[name] = function (...args) {
        if (args.some((arg) => arg?.behavior === 'smooth')) settle();
        return ours(scrollersOf(this, ...args), () => call.apply(this, args));
      };
    }
    for (const name of ['scroll', 'scrollTo', 'scrollBy']) {
      wrap(window, name, () => [root]);
      wrap(Element.prototype, name, (el) => [el]);
    }
    wrap(Element.prototype, 'scrollIntoView', upFrom);
    const { get, set } = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
    Object.defineProperty(Element.prototype, 'scrollTop', { configurable: true, enumerable: true, get, set(top) { ours([this], () => set.call(this, top)); } });
    // Focusing a button or a field without preventScroll scrolls to it.
    wrap(HTMLElement.prototype, 'focus', (el, options) => (options?.preventScroll ? [] : upFrom(el)));

    // ---------- what the owner does ----------
    const on = (type, fn, /** @type {EventTarget} */ target = window, options = {}) => target.addEventListener(type, fn, { capture: true, passive: true, ...options });
    // A press starting at x, y: dragging past SLOP, or on a scroller's own bar, scrolls until it is let go. Its later
    // events are heard on its target too: a touch's go only there once a repaint has taken the target off the page.
    function press(ev, { x, y }, { move, ends, point, bar = false }) {
      touchedAt = now();
      used = true;
      const path = pathOf(ev);
      const off = new AbortController();
      const drag = () => { gesture = { path, until: Infinity, scrolled: false }; };
      gesture = null;
      if (bar) drag();
      watch(Infinity);
      const release = () => {
        off.abort();
        const at = now();
        // A scroll event comes with a frame, which a busy page paints late, so the time left counts from the next one.
        const lifted = gesture;
        if (lifted) requestAnimationFrame(() => { lifted.until = now() + (lifted.scrolled ? SPAN.carry : SPAN.flick); });
        watchUntil = Math.max(at + SPAN.watch, sheetUntil);
      };
      for (const heard of [window, ev.target]) {
        on(move, (e) => {
          // A mouse let go over its scroll bar says so only on its next move.
          if (e.buttons === 0) { release(); return; }
          const to = point(e);
          if (!gesture && Math.hypot(to.x - x, to.y - y) > SLOP) drag();
        }, heard, { signal: off.signal });
        for (const type of ends) on(type, (e) => { if (!e.touches?.length) release(); }, heard, { signal: off.signal });
      }
      // The page going away takes the finger with it.
      on('visibilitychange', release, document, { signal: off.signal });
    }
    const fingerAt = (ev) => ({ x: ev.touches[0].clientX, y: ev.touches[0].clientY });
    on('touchstart', (ev) => { if (ev.touches.length === 1) press(ev, fingerAt(ev), { move: 'touchmove', ends: ['touchend', 'touchcancel'], point: fingerAt }); });
    on('pointerdown', (ev) => {
      if (ev.pointerType !== 'mouse') return;
      const mouseAt = (e) => ({ x: e.clientX, y: e.clientY });
      press(ev, mouseAt(ev), { move: 'pointermove', ends: ['pointerup', 'pointercancel'], point: mouseAt, bar: ev.target.clientWidth > 0 && ev.offsetX >= ev.target.clientWidth });
    });
    on('wheel', (ev) => { gesture = { path: pathOf(ev), until: now() + SPAN.carry, scrolled: false }; used = true; });
    on('keydown', () => { settle(); used = true; });
    on('input', settle);
    on('focusin', (ev) => { if (ev.target.matches(FIELD)) settle(); });
    for (const type of ['resize', 'popstate', 'hashchange']) on(type, settle);
    on('resize', settle, viewport);
    on('scroll', (ev) => { watch(now() + SPAN.watch); look(ev.target === document ? root : ev.target); });
    // Every sheet slides in and out by a CSS animation on its dialog (sheets.css .sheet).
    on('animationstart', (ev) => {
      if (!ev.target.matches('dialog')) return;
      sheetUntil = now() + SPAN.sheet;
      watch(sheetUntil);
    });

    // ---------- sending ----------
    on('visibilitychange', () => {
      hiddenAt = now();
      if (!document.hidden) return;
      cancelAnimationFrame(frame);
      frame = 0;
      watchUntil = 0;
      while (events.length) {
        const batch = take();
        if (navigator.sendBeacon('/_hub/jank', new Blob([JSON.stringify({ jank: batch })], { type: 'application/json' }))) continue;
        giveBack(batch);
        break;
      }
    }, document);
  }

  Object.assign(globalThis, { Jank: { LIMITS, start, stuck, take, giveBack } });
})();
