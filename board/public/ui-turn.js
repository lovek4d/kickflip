// A phone turned on its side and back: the line being read at the top of a scrolled box (readingLine), a place recorded
// once the page is still (rest), who holds their place through a turn (onTurn), and every scrolled box holding its own:
// an open sheet's body, the sidebar's list, and the page itself, as on the hub page. The board's own scroll holds its
// place in app-core.js. Load it after ui.js; it adds to BoardUI.
// docs/adr/2026-12-26-1130-a-turned-phone-keeps-the-line-being-read.md
(function () {
  const topOf = (/** @type {Range | Element} */ el) => el.getBoundingClientRect().top;
  // The character at offset in text node, as a range, which has a place on screen as an element does.
  function charAt(node, offset) {
    const range = document.createRange();
    range.setStart(node, offset);
    range.setEnd(node, offset + 1);
    return range;
  }
  // Text that doesn't scroll with the box, is only for screen readers, or is in a shut fold isn't a line of it.
  const APART = ['sticky', 'fixed', 'absolute'];
  const SHUT = 'details:not([open]) > :not(summary)';
  const wordFrom = (/** @type {Text} */ node, /** @type {number} */ offset) => node.data.slice(offset).split(/\s/, 1)[0];
  // Whether a line of text node at `at` on screen is below the foot of something in box that holds it, as the unseen rest
  // of a long message cut short is.
  function cutOff(node, at, box) {
    for (let el = node.parentElement; el !== box; el = el.parentElement) {
      const { height, bottom } = el.getBoundingClientRect();
      if (height && bottom <= at) return true;
    }
    return false;
  }
  // → the text node and offset of the first word in box that starts at or below top and above bottom, else null.
  function firstWord(box, top, bottom) {
    const walker = document.createTreeWalker(box, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (node) => {
      if (!(node instanceof Element)) return /\S/.test(node.textContent) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      const { height, bottom: end } = node.getBoundingClientRect();
      const above = height > 0 && end <= top;
      return above || node.matches(SHUT) || APART.includes(getComputedStyle(node).position) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
    });
    while (walker.nextNode()) {
      const node = /** @type {Text} */ (walker.currentNode);
      const whole = document.createRange();
      whole.selectNodeContents(node);
      const { height, bottom: end } = whole.getBoundingClientRect();
      if (!height || end <= top) continue;
      const words = [...node.data.matchAll(/\S+/g)];
      let [from, to] = [0, words.length];
      while (from < to) {
        const mid = (from + to) >> 1;
        if (topOf(charAt(node, words[mid].index)) < top) from = mid + 1; else to = mid;
      }
      if (from === words.length) continue;
      const offset = words[from].index;
      const at = topOf(charAt(node, offset));
      if (cutOff(node, at, box)) continue;
      return at < bottom ? { node, offset } : null;
    }
    return null;
  }
  // The line being read in what findBox finds, between top and bottom on screen. → {find, offset}: a function finding its
  // first word again as a range, null once it isn't drawn or another word is in its place, as when a repaint gives its
  // node to other text, and how far below top it is; null with no line there. A word whose text a repaint drew anew is found by its place in the thread message it is in, else in the box.
  function readingLine(findBox, { top, bottom }) {
    const word = firstWord(findBox(), top, bottom);
    if (!word) return null;
    let { node, offset } = word;
    const name = node.parentElement.closest('[data-line]')?.getAttribute('data-line');
    const part = () => { const box = findBox(); return box && name ? box.querySelector(`[data-line="${CSS.escape(name)}"]`) : box; };
    const before = document.createRange();
    before.setStart(part(), 0);
    before.setEnd(node, offset);
    const count = before.toString().length;
    const read = wordFrom(node, offset);
    const find = () => {
      const box = part();
      if (!box) return null;
      if (!box.contains(node) || offset >= node.length) {
        const texts = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
        let left = count;
        while (texts.nextNode() && left >= /** @type {Text} */ (texts.currentNode).length) left -= /** @type {Text} */ (texts.currentNode).length;
        if (!(texts.currentNode instanceof Text) || left >= texts.currentNode.length) return null;
        [node, offset] = [texts.currentNode, left];
      }
      if (wordFrom(node, offset) !== read || node.parentElement.closest(SHUT)) return null;
      const range = charAt(node, offset);
      return range.getBoundingClientRect().height > 0 ? range : null;
    };
    return { find, offset: topOf(charAt(node, offset)) - top };
  }

  // How long, in ms, the page is still before a place is recorded. An iPhone can scroll the page and lay it out anew up
  // to 200 ms before the resize that says it has turned, and that scroll is never recorded.
  const STILL = 400;
  // The width the page is laid out at, which a pinch zoom leaves alone.
  const widthNow = () => document.documentElement.clientWidth;
  // The width of the page the places were recorded at, first read as one is asked for: reading it lays the page out.
  let width = null;
  const due = new Set();
  let wait;
  // Calls settle, which records a place, once nothing has asked for a record for STILL ms; at a new width the resize is
  // still to come, and none is made.
  function rest(settle) {
    width ??= widthNow();
    due.add(settle);
    clearTimeout(wait);
    wait = setTimeout(() => {
      if (widthNow() !== width) return;
      const now = [...due];
      due.clear();
      now.forEach((record) => record());
    }, STILL);
  }

  // Each place held through a turn: start() as the page's width changes, the browser having moved the page by then, so
  // it goes by the place recorded before; then hold(last) at once and at each of these times after, in ms. Safari scrolls
  // the page itself as it turns, once more some 300 ms on, and nothing says when it is done.
  const HOLDS = [50, 300, 900, 1500];
  const holders = new Set();
  let timers = [];
  const holdAll = (last) => { for (const holder of holders) holder.hold(last); };
  function schedule() {
    timers.forEach(clearTimeout);
    timers = HOLDS.map((ms, i) => setTimeout(() => {
      const last = i === HOLDS.length - 1;
      if (last) timers = [];
      holdAll(last);
    }, ms));
  }
  function resized() {
    if (widthNow() !== width) {
      width = widthNow();
      clearTimeout(wait);
      due.clear();
      for (const holder of holders) holder.start();
    } else if (!timers.length) return;
    holdAll(false);
    schedule();
  }
  // Adds holder, {start, hold, settle?}, settle what it passes to rest. → what removes it.
  function onTurn(holder) {
    holders.add(holder);
    return () => { holders.delete(holder); due.delete(holder.settle); };
  }

  // Each scrolled box and its place: {line, top, held, at}. No line means the box's end, such as a log being followed, or
  // its top. held while a turn puts it back, until the owner touches it; at is the scroll the turn left it at, and a box
  // still there keeps its place, so turning back is exact. The page is a box too, where no board holds its scroll.
  const boxes = new Map();
  // The boxes scrolled, or drawn anew, since their places were recorded.
  const moved = new Set();
  const isPage = (box) => box === document.scrollingElement;
  // Whether box's place is held here: the board's column, and the page's scroll while a board is shown, are app-core.js's.
  const ours = (box) => box?.isConnected && !box.matches('.split > main') && !(isPage(box) && document.querySelector('.view-board'));
  // Whether el is in box. A sheet over the page isn't in the page, whose scroll it leaves alone.
  const inBox = (box, el) => box.contains(el) && !(isPage(box) && el.closest?.('dialog'));
  // A box's part in view, below what it keeps clear at its top. The page's is below its header where that is stuck to
  // the top, as on a wide screen; a phone upright has it at the foot.
  const viewOf = (box) => {
    if (isPage(box)) {
      const header = document.querySelector('body > :not(.sidebar) > .top');
      return { top: header && getComputedStyle(header).position === 'sticky' ? header.getBoundingClientRect().bottom : 0, bottom: innerHeight };
    }
    const { top, bottom } = box.getBoundingClientRect();
    return { top: top + (parseFloat(getComputedStyle(box).scrollPaddingTop) || 0), bottom };
  };
  function settleBoxes() {
    for (const box of boxes.keys()) if (!ours(box)) boxes.delete(box);
    for (const box of moved) {
      const kept = boxes.get(box);
      // A box still where a turn left it keeps its place, unless its line was drawn anew and is gone.
      if (!ours(box) || (kept?.at === box.scrollTop && (!kept.line || kept.line.find()))) continue;
      const atEnd = box.scrollHeight - box.clientHeight - box.scrollTop <= 1;
      const line = atEnd || !(box.scrollTop > 0) ? null : readingLine(() => box, viewOf(box));
      if (box.scrollTop > 0 && (atEnd || line)) boxes.set(box, { line, top: false, held: false, at: null }); else boxes.delete(box);
    }
    moved.clear();
  }
  // A box can take its new width after the resize, as an iPhone's sheet does, so while a turn holds it, it goes back at
  // each size change of it or what it holds, before that is drawn. Made at the first turn, a page with no turn needing none.
  let sizes;
  const boxHolder = {
    settle: settleBoxes,
    start() {
      moved.clear();
      sizes ??= new ResizeObserver(() => boxHolder.hold(false));
      sizes.disconnect();
      // A box being typed in keeps the box typed in in view instead (ui-sheet.js fit), which a held line would undo.
      const typed = document.activeElement?.matches('textarea, input:not([type=radio], [type=checkbox])') ? document.activeElement : null;
      // A page with no place recorded was at its top, which the browser's own scroll can have left.
      const page = document.scrollingElement;
      if (ours(page) && !boxes.has(page)) boxes.set(page, { line: null, top: true, held: false, at: null });
      for (const [box, kept] of boxes) {
        if (!ours(box)) { boxes.delete(box); continue; }
        if (typed && inBox(box, typed)) { letGo(kept); continue; }
        kept.held = true;
        for (const el of [box, ...box.children]) sizes.observe(el);
      }
    },
    hold(last) {
      if (last) sizes.disconnect();
      for (const [box, kept] of boxes) {
        if (!kept.held) continue;
        const word = kept.line?.find();
        if (word) box.scrollTop += topOf(word) - viewOf(box).top - kept.line.offset;
        else if (!kept.line) box.scrollTop = kept.top ? 0 : box.scrollHeight;
        kept.at = box.scrollTop;
        kept.held = !last;
      }
    },
  };
  function restBox(box) {
    moved.add(box);
    rest(settleBoxes);
  }
  const letGo = (kept) => Object.assign(kept, { held: false, at: null });

  if (typeof document !== 'undefined') {
    onTurn(boxHolder);
    globalThis.addEventListener?.('resize', resized);
    globalThis.addEventListener?.('scroll', (ev) => {
      const box = /** @type {Element} */ (ev.target === document ? document.scrollingElement : ev.target);
      // A box a turn holds is put back, not recorded.
      if (typeof box?.scrollTop === 'number' && ours(box) && !boxes.get(box)?.held) restBox(box);
    }, { capture: true, passive: true });
    // A box drawn anew, as the hub page is at each answer, has its place read again, the words it was recorded by maybe
    // gone. One already waiting to be read doesn't put the wait off.
    new MutationObserver((changes) => {
      for (const [box, kept] of boxes) if (!kept.held && !moved.has(box) && changes.some((c) => box.contains(c.target))) restBox(box);
    }).observe(document, { childList: true, subtree: true, characterData: true });
    // A sheet that closes can open next on something else, at its top, which sends no scroll.
    globalThis.addEventListener?.('close', (ev) => {
      for (const [box, kept] of boxes) if (/** @type {Element} */ (ev.target).contains(box)) { letGo(kept); restBox(box); }
    }, true);
    for (const type of ['pointerdown', 'touchmove', 'wheel', 'keydown']) {
      globalThis.addEventListener?.(type, (ev) => { for (const [box, kept] of boxes) if (type === 'keydown' || inBox(box, /** @type {Element} */ (ev.target))) letGo(kept); }, { capture: true, passive: true });
    }
  }

  Object.assign(globalThis.BoardUI, { readingLine, rest, onTurn });
})();
