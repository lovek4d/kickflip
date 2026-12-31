// What a prototype's option files get, on the stage board/server.mjs serves from prototype-stage.html for each topic recorded
// with board.mjs prototype add (docs/adr/2026-11-01-1448-the-board-serves-every-prototype-from-one-template.md). The
// viewer, prototype.html, frames the stage, which runs in an opaque origin of its own (a sandbox header, no
// allow-same-origin: docs/adr/2026-11-18-0523-previews-run-in-a-sandboxed-opaque-origin.md), so an option reads and sends
// nothing as the board: no cookies, no localStorage, no same-origin fetch, no reach into the page around it. Its file,
// public/prototypes/<topic>/<KEY>.js, is a module:
//   export function render(stage, kit) { stage.innerHTML = kit.hub(); return () => {…} }   // the cleanup is optional
// An option draws any board class at any width: prototype-stage.html undoes the board's width-gated hides in the stage (.board-pane, .key-hint).
// render runs on every switch to that option with a fresh, empty stage; it may be async. The stage contains its layout
// and paint, and the stage is a frame, so nothing in it, position: fixed included, can cover the viewer's bar or its ✕.
//   kit.sidebar(data?, {here, switching, device, head, height})  ui-sidebar.js sidebar() as an open drawer card in the
//                                       page's flow, rail width from 900px; head shows its Kickflip header
//   kit.hub(data?)                      the Hub page (view-hub.js) in flow: {usage, usageCard (HTML in its place),
//                                       afterUsage (HTML), hub, settings: [[id, title, sub]], header}
//   kit.cards(items?, {lanes})          board cards (ui-cards.js workLines) in their lanes, or one list with lanes false
//   kit.sheet(html, {title})            a sheet drawn in flow over a dimmed strip, not a real dialog
//   kit.toast(text)                     the page's toast
//   kit.on(target, type, fn, opts)      a listener removed on the next switch
//   kit.fake                            made-up data: at(ms), sites(), usage({claude, codex}), sidebar(), hub(), items()
//   kit.esc                             HTML escaping
// The stage loads every script app.html does, in its order, so BoardUI and HubUI, every real renderer included, are globals too. A link in the stage never navigates and a form never
// submits: each toasts unless the option's own handler shows a toast. Listeners an option adds to document or window,
// and its timers, end on the next switch. Interactions must work on a tap: a phone has no hover.
// At phone width (under 600px) the page caps every box in the stage to the stage's width and stacks an option's side-by-side
// panels in one column, whether they sit in a grid, a flex row (wrapping or not) or inline-block (phoneFit below).
// A frame laid out wider than the phone (a 720px or desktop mock) keeps its own layout and scrolls sideways in its box.
// Fields in the stage are 16px, so iOS Safari doesn't zoom when one gets focus.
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
  function fitPhone(stage, ends) {
    let queued = false;
    const observer = new MutationObserver(() => queue());
    const run = () => { queued = false; observer.disconnect(); phoneFit(stage); observer.observe(stage, { childList: true, subtree: true }); };
    const queue = () => { if (!queued) { queued = true; requestAnimationFrame(run); } };
    const mq = matchMedia(PHONE);
    mq.addEventListener('change', queue);
    ends.push(() => { observer.disconnect(); mq.removeEventListener('change', queue); });
    run();
  }

  const at = (ms) => new Date(Date.now() + ms).toISOString();
  const svg = (paths) => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
  const siteIcon = (color, paths) => `<span class="icon" style="--c:${color}" aria-hidden="true">${svg(paths)}</span>`;
  // An idle board's sub line as hub/home.mjs statusLine's data, with its lane chips.
  const lanes = (...l) => ({ status: { shape: 'dot', colour: 'grey', word: 'idle' }, stale: false, chips: l.map(([lane, text]) => ({ lane, text })) });
  const reading = (five, week, agoMs, resetH, weekD) => ({ at: at(-agoMs), five_hour: { used_percentage: five, resets_at: at(resetH * 3600_000), state: 'live' }, seven_day: { used_percentage: week, resets_at: at(weekD * 86400_000), state: 'live' } });
  const fake = {
    at,
    sites: () => [
      { route: 'backend-audit', title: 'Backend Audit', board: true, count: 0, created: '2026-10-22T21:47:40Z', icon: siteIcon('#8b5cf6', '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/><path d="m8.5 11 1.8 1.8 3.4-3.6"/>'), sub: lanes(['review', '3 review'], ['todo', '15 todo']) },
      { route: 'hub-orchestrator', title: 'Hub Orchestrator', board: true, count: 1, created: '2026-10-29T21:49:30Z', icon: siteIcon('#f97316', '<rect x="3" y="3" width="18" height="7" rx="2"/><rect x="3" y="14" width="18" height="7" rx="2"/><path d="M7 6.5h.01M7 17.5h.01"/>'), sub: lanes(['progress', '3 doing'], ['todo', '9 todo']) },
      { route: 'ios-orchestrator', title: 'iOS Orchestrator', board: true, count: 0, created: '2026-10-22T19:19:11Z', icon: siteIcon('#3b82f6', '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/>'), sub: lanes(['review', '4 review'], ['todo', '6 todo']) },
    ],
    // Percent used in each product's 5-hour window, or [5-hour, week]; null leaves that product's reading out.
    usage: ({ claude = 34, codex = 12 } = {}) => ({
      ...(claude === null ? {} : { claude: reading(...[claude, 61].flat().slice(0, 2), 2 * 60_000, 3.4, 2.6) }),
      ...(codex === null ? {} : { codex: reading(...[codex, 40].flat().slice(0, 2), 6 * 60_000, 1.2, 4.1) }),
    }),
    sidebar: () => ({ total: 1, sites: fake.sites(), hub: { tone: 'ok', word: 'healthy', detail: '3 of 3 sites up' }, notifications: { state: 'on' }, usage: fake.usage() }),
    hub: () => ({
      usage: fake.usage(),
      hub: { tone: 'ok', word: 'healthy', detail: '3 of 3 sites up' },
      settings: [['notifications', 'Notifications', 'Pushes on · This device on'], ['nightly', 'Overnight work', '2:00am'],
        ['codex', 'Codex share', 'Auto'], ['rules', 'Rules for every board', '1 rule'], ['closed', 'Closed boards', 'No closed boards']],
    }),
    items: () => [
      { lane: 'review', title: 'Audit log keeps the actor on bulk updates', ref: 'INT-41', pr: { url: 'https://github.com/o/app/pull/312', number: 312, state: 'OPEN', isDraft: false, checks: { state: 'pass' } }, reviewers: ['Quinn'], review: { Quinn: { state: 'sent', since: at(-200 * 60_000) } } },
      { lane: 'progress', title: 'Rate limits per API key', ref: 'INT-43', builder: { progress: 'Writing the limiter test', words: 'Writing the limiter test', at: at(-4 * 60_000) } },
      { lane: 'todo', title: 'Drop the unused lead_sources index', ref: 'INT-44', next: 'Ready to start' },
    ],
  };

  function sidebar(data = fake.sidebar(), { here = '', switching = false, device = null, head = false, height = null } = {}) {
    const style = height ? ` style="height:${Number(height)}px"` : '';
    return `<aside class="sidebar kit-sidebar${head ? ' kit-head' : ''}${switching ? ' ks-on' : ''}" aria-label="Boards"${style}>${BoardUI.sidebar(data, { here, switching, device })}</aside>`;
  }

  function hub(data = {}) {
    const d = { ...fake.hub(), header: true, ...data };
    const { row, tile, CHEVRON } = HubUI;
    const settings = d.settings.map(([id, title, sub]) => `<button type="button" class="hub-setting" data-setting="${esc(id)}" data-kit-inert aria-haspopup="dialog"><span class="text"><span class="title">${esc(title)}</span><span class="sub">${esc(sub)}</span></span>${CHEVRON}</button>`).join('');
    const usage = d.usageCard ?? HubUI.usageCard(d.usage);
    const header = d.header ? BoardUI.header({ lead: 'logo', title: 'Hub', time: 'now', logoHref: '/_hub/' }) : '';
    return `<div class="hub-view view-hub kit-hub">${header}<main class="has-top"><div class="hub-status">${usage}${d.afterUsage || ''}<h2 class="label">Health</h2>
<div class="group">${row({ icon: tile('power', { ok: 'var(--color-success)', wait: 'var(--color-notice)' }[d.hub.tone] || 'var(--color-danger)'), title: 'Hub', sub: `<span class="st ${esc(d.hub.tone)}">${esc(d.hub.word)}</span> · ${esc(d.hub.detail)}` })}</div>
<p class="note">The hub runs every site and restarts one that stops. A board's links are what the hub owes it: GitHub polling, events (its session and a watcher run, or the hub can start it), pushes and reviewer links.</p></div>
<section class="hub-settings"><h2 class="label">Hub settings</h2>${settings}</section>
<div class="hub-foot"><footer><span class="host">mac.example.ts.net</span><br><span class="brand"><a href="https://kickflip.sh">kickflip.sh</a> / v0.4.2</span></footer></div></main></div>`;
  }

  const LANES = [['review', 'In Review'], ['progress', 'In Progress'], ['todo', 'Todo'], ['done', 'Done']];
  function card(it, i) {
    const full = { key: `w/C${i}`, id: `C${i}`, kind: 'work', ref: `C${i}`, lane: 'todo', deps: [], blockedBy: [], ownerBlock: null, bumpable: false, isNew: false,
      reviewers: [], review: {}, pr: null, builder: null, next: null, ...it };
    return `<details class="item" data-key="${esc(full.key)}"><summary class="work"><span class="status ${esc(full.lane)}"></span><div class="title-wrap">${BoardUI.workLines(full)}</div></summary></details>`;
  }
  function cards(items = fake.items(), { lanes: grouped = true } = {}) {
    if (!grouped) return `<div class="view-board kit-cards"><div class="lane"><div class="list">${items.map(card).join('')}</div></div></div>`;
    return `<div class="view-board kit-cards">${LANES.map(([id, name]) => {
      const list = items.map((it, i) => [it, i]).filter(([it]) => (it.lane || 'todo') === id);
      return list.length ? `<details class="lane" data-lane="${id}" open><summary><span class="lane-name">${name}</span><span class="count">${list.length}</span></summary><div class="list">${list.map(([it, i]) => card(it, i)).join('')}</div></details>` : '';
    }).join('')}</div>`;
  }

  const sheet = (html, { title = '' } = {}) => `<div class="kit-sheet-strip"><section class="kit-sheet" role="group" aria-label="${esc(title)}"><div class="sheet-head"><h2>${esc(title)}</h2><button type="button" data-kit-inert aria-label="Close sheet">✕</button></div><div class="kit-sheet-body">${html}</div></section></div>`;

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

  const kit = { sidebar, hub, cards, sheet, toast, on, fake, esc };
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

  // Runs fn once the page has painted what it holds now.
  const afterPaint = (fn) => requestAnimationFrame(() => wait(fn));

  // The viewer (prototype.html): the switcher's pill over the stage's frame, which joins the page once the pill has
  // painted, loads at the option shown by then and is sent each switch after, {kickflip: 'prototype', option}. The stage sends back the ←/→ keys and
  // swipes made in it, {kickflip: 'prototype-step', step}, which switch as the viewer's own do, and a pull down at its top,
  // {kickflip: 'pull'} (pull-relay.js), which the viewer passes on to the sheet framing it. The page's dark-mode pick
  // goes in the frame's URL, since the stage can't read the board's localStorage.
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
    let sw = null;
    nativeAdd.call(window, 'message', (e) => {
      if (e.source === frame.contentWindow && e.data?.kickflip === 'pull' && parent !== window) { parent.postMessage(e.data, '*'); return; }
      if (e.source !== frame.contentWindow || e.data?.kickflip !== 'prototype-step' || ![1, -1].includes(e.data.step)) return;
      sw?.go(PrototypeSwitcher.optionAt(sw.prototypeOptions, sw.prototypeOption, e.data.step));
    });
    const prototypeOptions = Object.fromEntries(data.options.map((o) => [o.key, o.label]));
    sw = PrototypeSwitcher.mount({ prototypeOptions, initial: data.options[0].key, demo: `prototype-${data.topic}.demo`, render(key) {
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
    return sw;
  }

  // The stage (prototype-stage.html): draws the option data names, a kept prototype's (ui-prototype.js), or the URL's, then
  // each option the viewer framing it sends. A demo is the stage as a page of its own, so it shows its URL's alone.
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

    async function render(key) {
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
        stage.innerHTML = `<p class="kit-missing">Option ${esc(key)} has no file yet: write public/${esc(option.file)}, exporting render(stage, kit).</p>`;
        settle();
        firstDrawn();
        return;
      }
      live = true;
      try {
        const mod = await import(new URL(option.src, location.href).href);
        if (n !== shown) return;
        const out = await mod.render(stage, kit);
        if (n === shown) cleanup = typeof out === 'function' ? out : null;
        else if (typeof out === 'function') out();
      } catch (err) {
        console.error(err);
        if (n === shown) stage.innerHTML = `<p class="kit-missing">Option ${esc(key)} failed: ${esc(err?.message || err)}</p>`;
      }
      fitPhone(stage, ends);
      settle();
      firstDrawn();
    }

    nativeAdd.call(window, 'message', (e) => {
      if (e.source !== parent || e.data?.kickflip !== 'prototype' || !keys.includes(e.data.option) || e.data.option === current) return;
      render(e.data.option);
    });
    // ←/→ and a sideways swipe in the stage switch the viewer's option, as they do outside it.
    const step = (n) => { if (parent !== window) parent.postMessage({ kickflip: 'prototype-step', step: n }, '*'); };
    nativeAdd.call(document, 'keydown', (e) => {
      if (PrototypeSwitcher.typing(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'ArrowRight') step(1);
    });
    if (parent !== window) pullRelay(document, (message) => parent.postMessage(message, '*'));
    let touch = null;
    nativeAdd.call(document, 'touchstart', (e) => { touch = PrototypeSwitcher.swipeStart(e); }, { passive: true });
    nativeAdd.call(document, 'touchend', (e) => {
      const t = e.changedTouches[0];
      const n = touch && t ? PrototypeSwitcher.swipeStep(touch, { x: t.clientX, y: t.clientY }) : 0;
      touch = null;
      if (n) step(n);
    }, { passive: true });
    render(PrototypeSwitcher.startOption(keys, data.option ?? new URLSearchParams(location.search).get('variant'), keys[0]));
    return { render };
  }

  globalThis.PrototypeKit = { ...kit, start, stage, drawn };
})();
