// How every pulse on the page beats, and how it ends.
// Every pulse beats on one clock: each one that starts is set to the document timeline's origin, so a card's running
// step and its status dot blink together, and a redraw that draws a new copy never restarts the beat
// (docs/adr/2026-11-06-0038-a-progress-bar-pulses-one-step-at-a-time.md).
// A pulse ends the short way: an icon that stops pulsing goes from the opacity it has to full, and one that is gone to
// nothing, its space closing after it
// ([A pulse ends from the opacity it has](../../docs/adr/2027-01-01-1531-a-pulse-ends-from-the-opacity-it-has.md)).
// The shell loads it on every page. ui.js setHTML keeps a fading copy (.fading) out of its patching.
(function () {
  // The pulses' keyframes: the opacity each falls to, and whether it fades its fill (a bar's step) in place of itself.
  const PULSES = { pulse: { floor: 0.35 }, 'pulse-fill': { floor: 0.35, fill: true }, 'sb-pulse': { floor: 0.35 }, 'send-pulse': { floor: 0.5 } };
  // How long an ending takes over the whole way, and how long a pulse that starts again before its ending is over takes
  // to join the beat.
  const WHOLE_MS = 700;
  const REJOIN_MS = 350;
  // The host's answer after the page comes back says what changed while nobody looked, so nothing ends in view this long.
  const BACK_MS = 3000;

  // CSS ease-in-out, cubic-bezier(.42, 0, .58, 1), which each half of a beat takes.
  function ease(x) {
    let [lo, hi] = [0, 1];
    for (let i = 0; i < 20; i++) {
      const t = (lo + hi) / 2;
      if (3 * (1 - t) ** 2 * t * 0.42 + 3 * (1 - t) * t * t * 0.58 + t ** 3 < x) lo = t; else hi = t;
    }
    return 3 * (1 - lo) * lo * lo + lo ** 3;
  }
  // A pulse at a time on the clock → its opacity, and whether it is fading.
  function beatAt(at, { beat, floor }) {
    const half = (at % beat) / (beat / 2);
    return half < 1 ? { from: 1 - (1 - floor) * ease(half), falling: true } : { from: floor + (1 - floor) * ease(half - 1), falling: false };
  }
  // The ending of an icon at opacity from: {to, ms, easing}. One that turns round starts slowly, one that goes on doesn't.
  function pulseEnding({ from, falling }, { floor, gone = false }) {
    const share = gone ? from : (1 - from) / (1 - floor);
    return { to: gone ? 0 : 1, ms: WHOLE_MS * share, easing: falling === gone ? 'ease-out' : 'ease-in-out' };
  }

  // Each icon that pulses or is settling: its pulse, and the animation over it, which goes from one opacity to another,
  // or to the beat itself where to is null.
  /** @type {Map<any, {pulse: any, anim?: Animation, from?: number, to?: number | null}>} */
  const live = new Map();
  // Each copy still fading out where its icon was.
  /** @type {Map<any, {like: any, pulse: any, anim: Animation, from: number}>} */
  const ghosts = new Map();
  let quietUntil = 0;
  const quiet = () => document.hidden || performance.now() < quietUntil;
  const pulsesReturn = () => { quietUntil = performance.now() + BACK_MS; };

  const progressOf = (anim) => anim?.effect?.getComputedTiming().progress ?? null;
  /** @param {{pulse: any, anim?: Animation, from?: number, to?: number | null}} entry */
  function stateOf({ pulse, anim, from = 1, to = null }) {
    const beat = beatAt(Number(document.timeline.currentTime), pulse);
    const progress = progressOf(anim);
    if (progress === null) return to === null ? beat : { from: to, falling: false };
    const end = to ?? beat.from;
    return { from: from + (end - from) * progress, falling: end < from };
  }
  // A start alone, whose end is whatever the element shows beneath it: its own opacity at rest, or the beat.
  function over(el, pulse, from, timing) {
    return el.animate([{ offset: 0, ...(pulse.fill ? { backgroundColor: `color-mix(in srgb, var(--bar-fill) ${from * 100}%, transparent)` } : { opacity: from }) }], timing);
  }

  const pulses = (el) => getComputedStyle(el).animationName.split(', ').some((name) => Object.hasOwn(PULSES, name));
  function settle(el, pulse, state) {
    const { ms, easing } = pulseEnding(state, pulse);
    const anim = over(el, pulse, state.from, { duration: ms, easing });
    live.set(el, { pulse, anim, from: state.from, to: 1 });
    anim.onfinish = () => { if (live.get(el)?.anim === anim) live.delete(el); };
    // One step of a bar moves at a time, so the next stays empty until this one is full.
    const next = pulse.fill && el.parentElement.querySelector('i.now');
    if (next) next.animate([{ backgroundColor: 'var(--line)' }, { backgroundColor: 'var(--line)' }], { duration: ms });
  }
  function rejoin(el, pulse, from) {
    live.set(el, { pulse, anim: over(el, pulse, from, { duration: REJOIN_MS, easing: 'ease-in-out' }), from, to: null });
  }
  // The pulse of name on el, whose beat is its animation's own length.
  const pulseOf = (name, beat) => ({ ...PULSES[name], beat });
  // An icon drawn anew where another was takes over from the opacity that one had.
  function takeOver(el, pulse, state) {
    if (pulses(el)) rejoin(el, pulse, state.from); else settle(el, pulse, state);
  }

  // An icon is the same one as another where it is of one kind and has the same words, for a chip. A dot or a thread
  // line's mark has nothing of its own to know it by, so only one drawn in the same change, or around it, is the same.
  const KINDS = ['.status', '.card-bell', '.card-bump', '.card-force', '.tag-chip', '.add-chip', '.chip', '.mark', '.it-i'];
  const NAMELESS = ['.mark', '.it-i'];
  const likeOf = (el) => ({ kind: KINDS.find((kind) => el.matches(kind)), words: el.textContent });
  // whole: the piece that left was more than a line, such as a card, so the others in its parent are no such place.
  function sameIn(parent, { kind, words }, added, whole = false) {
    if (!kind) return null;
    const within = (n) => [n, ...n.querySelectorAll(kind)];
    const pool = whole || NAMELESS.includes(kind) ? [parent, ...added.filter((n) => parent.contains(n)).flatMap(within)] : within(parent);
    return pool.find((n) => n.matches(kind) && n.textContent === words && !live.has(n) && !n.closest('.fading')) ?? null;
  }

  // What left the page with el: the outermost piece, the parent it was in, and where in it, by the change's records.
  function leftWith(el, records) {
    for (let node = el; ;) {
      while (node.parentNode) node = node.parentNode;
      const record = records.findLast((r) => [...r.removedNodes].includes(node));
      if (!record) return null;
      if (record.target.isConnected) return { piece: node, parent: record.target, record };
      node = record.target;
    }
  }
  // Puts a ghost where the piece was, before whatever was drawn there since. → false where the place is gone too.
  function putBack(ghost, { parent, record }, added) {
    const { nextSibling: next, previousSibling } = record;
    if (next?.parentNode === parent && !added.includes(next)) { parent.insertBefore(ghost, next); return true; }
    let before = previousSibling;
    while (before && added.includes(before)) before = before.previousSibling;
    if (before && before.parentNode !== parent) return false;
    parent.insertBefore(ghost, before ? before.nextSibling : parent.firstChild);
    return true;
  }
  // A piece no longer than a line, whose words go with its icon. A message, a row that is a link and a card are more.
  const isLine = (piece) => !piece.matches('a, details, .sb-row, .hold-banner, .msg:not(.status-line)') && !piece.querySelector('div, p, details, form, ul, ol, table');
  // What fades of a piece that left: the whole line, or the icon alone where the line has other words now.
  function fadingPart(el, piece, parent, added) {
    if (piece === el) return el;
    if (!isLine(piece)) return null;
    const beside = added.filter((n) => n.parentNode === parent && n.textContent.trim());
    // A new line of its kind stands where this one was.
    if (piece.tagName === 'DIV') return beside.some((n) => n.classList?.contains(piece.classList[0])) ? null : piece;
    return beside.length && piece.textContent.trim() ? el.closest('.it') ?? el : piece;
  }
  // What the page finds a piece by, which its copy must not answer to.
  const NAMES = ['id', 'data-key', 'data-event', 'data-thread', 'data-send', 'data-try', 'data-unsend', 'data-since'];
  const onScreen = (el) => { const { top, bottom } = el.getBoundingClientRect(); return bottom > 0 && top < innerHeight; };
  // Fades out a copy of part, which place(ghost) puts in the page; el, in it, keeps the opacity it had. An icon alone
  // leaves its word (ui-icon-text.js iconText) behind.
  function fade(el, part, pulse, state, place) {
    const like = likeOf(el);
    const path = [];
    for (let n = el; n !== part; n = n.parentNode) path.unshift([...n.parentNode.children].indexOf(n));
    const ghost = part.cloneNode(true);
    const icon = path.reduce((n, i) => n.children[i], ghost);
    icon.style.animation = 'none';
    if (ghost.matches('.it')) ghost.querySelector(':scope > .it-w')?.remove();
    for (const n of [ghost, ...ghost.querySelectorAll('*')]) for (const name of NAMES) n.removeAttribute(name);
    ghost.classList.add('fading');
    ghost.hidden = false;
    ghost.inert = true;
    ghost.setAttribute('aria-hidden', 'true');
    if (!place(ghost)) return;
    // One above the screen would move what is being read as it closes.
    if (!ghost.checkVisibility() || !onScreen(ghost)) { ghost.remove(); return; }
    if (icon !== ghost) icon.style.opacity = String(state.from);
    const { ms, easing } = pulseEnding(state, { floor: pulse.floor, gone: true });
    const from = icon === ghost ? state.from : 1;
    const anim = ghost.animate([{ opacity: from }, { opacity: 0 }], { duration: ms, easing, fill: 'forwards' });
    ghosts.set(ghost, { like, pulse, anim, from: state.from });
    anim.onfinish = () => { ghosts.delete(ghost); ghost.remove(); watch(); };
  }

  // Ends what the change in records stopped. It runs before the page paints the change, so nothing shows a jump.
  function endPulses(records) {
    // What is new: a node both added and removed only moved.
    const removed = new Set(records.flatMap((r) => [...r.removedNodes]));
    const added = [...new Set(records.flatMap((r) => [...r.addedNodes]))].filter((n) => n.isConnected && !removed.has(n) && !ghosts.has(n));
    const pieces = added.filter((n) => n.nodeType === 1);
    const still = quiet();
    for (const [ghost, { like, pulse, anim, from }] of [...ghosts]) {
      const back = ghost.isConnected && sameIn(ghost.parentNode, like, pieces);
      if (ghost.isConnected && !back) continue;
      const state = { from: from * (1 - (progressOf(anim) ?? 1)), falling: true };
      ghosts.delete(ghost);
      ghost.remove();
      if (back && !still) takeOver(back, pulse, state);
    }
    const faded = new Set();
    for (const [el, entry] of [...live]) {
      const { pulse, to = null } = entry;
      const hid = el.closest('[hidden]');
      const here = el.isConnected && !hid;
      const beats = here && pulses(el);
      if (here && beats === (to === null)) continue;
      const state = stateOf(entry);
      entry.anim?.cancel();
      live.delete(el);
      if (beats) { rejoin(el, pulse, state.from); continue; }
      if (still) continue;
      if (here) { settle(el, pulse, state); continue; }
      // A strip of bars has its own way out (app-cards.js moveStrips).
      if (pulse.fill) continue;
      if (el.isConnected) {
        if (hid === el || isLine(hid)) fade(el, hid, pulse, state, (ghost) => { hid.after(ghost); return true; });
        continue;
      }
      const left = leftWith(el, records);
      if (!left || left.piece.classList.contains('fading')) continue;
      const same = sameIn(left.parent, likeOf(el), pieces, left.piece !== el && !isLine(left.piece));
      if (same) { takeOver(same, pulse, state); continue; }
      const part = fadingPart(el, left.piece, left.parent, added);
      if (!part || faded.has(part)) continue;
      faded.add(part);
      fade(el, part, pulse, state, (ghost) => putBack(ghost, left, added));
    }
    watch();
  }

  /** @type {MutationObserver | undefined} */
  let observer;
  // Watches the page only while something pulses or ends, and never its own changes.
  function watch() {
    observer ??= new MutationObserver(endPulses);
    observer.disconnect();
    if (live.size || ghosts.size) observer.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'disabled', 'hidden', 'data-page-state', 'data-host-state'] });
  }

  function onePulse(ev) {
    const name = ev.animationName;
    if (!Object.hasOwn(PULSES, name)) return;
    const el = ev.target;
    for (const a of el.getAnimations()) {
      if (a.animationName !== name) continue;
      a.startTime = 0;
      // One that joins the beat from its ending keeps the animation that takes it there.
      if (!live.has(el)) live.set(el, { pulse: pulseOf(name, a.effect.getComputedTiming().duration) });
    }
    watch();
  }
  // How long el, a bar's step that the page just redrew, takes to fill once its pulse ends: 0 where it wasn't pulsing.
  function pulseLeft(el) {
    const entry = live.get(el);
    return entry && !pulses(el) && !quiet() ? pulseEnding(stateOf(entry), entry.pulse).ms : 0;
  }

  Object.assign(globalThis.BoardUI ||= {}, { onePulse, beatAt, pulseEnding, pulseLeft, pulsesReturn });
  // A test that only draws markup loads the page's ui files with no document.
  globalThis.document?.addEventListener('animationstart', onePulse);
  globalThis.document?.addEventListener('visibilitychange',() => { if (!document.hidden) pulsesReturn(); });
})();
