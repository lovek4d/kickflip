// A phone turned on its side and back: the line being read at the top of a scrolled box (readingLine), who holds their
// place through a turn (onTurn), and every box scrolled inside the page, an open sheet's body or the sidebar's list,
// holding its own. The board's lanes hold theirs in app-core.js. Load it after ui.js; it adds to BoardUI.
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
      return above || node.matches('details:not([open]) > :not(summary)') || APART.includes(getComputedStyle(node).position) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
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
  // first word again as a range, null once it isn't drawn, and how far below top it is; null with no line there. A word
  // whose text a repaint drew anew is found by its place in the thread message it is in, else in the box.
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
      const range = charAt(node, offset);
      return range.getBoundingClientRect().height > 0 ? range : null;
    };
    return { find, offset: topOf(charAt(node, offset)) - top };
  }

  // Each place held through a turn: start() as it begins, the old layout still readable, then hold(last) as the size
  // changes and at each of these times after, in ms. Safari scrolls the page itself as it turns, once more some 300 ms
  // on, and nothing says when it is done.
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
  // Adds holder, {start, hold}. → what removes it.
  function onTurn(holder) {
    holders.add(holder);
    return () => holders.delete(holder);
  }

  // Each scrolled box and its place: {line, at}, at the scroll it was last put to; no line means the box's end, such as a
  // log being followed. Kept until the owner touches the box or it is scrolled some other way, so turning back is exact.
  const boxes = new Map();
  // A box's part in view, below what it keeps clear at its top.
  const viewOf = (box) => {
    const { top, bottom } = box.getBoundingClientRect();
    return { top: top + (parseFloat(getComputedStyle(box).scrollPaddingTop) || 0), bottom };
  };
  const boxHolder = {
    start() {
      for (const [box, { at }] of boxes) if (box.scrollTop !== at) boxes.delete(box);
      for (const box of document.body.querySelectorAll('*')) {
        // The board's own column is app-core.js's.
        if (!(box.scrollTop > 0) || boxes.has(box) || box.matches('.split > main')) continue;
        const atEnd = box.scrollHeight - box.clientHeight - box.scrollTop <= 1;
        const line = atEnd ? null : readingLine(() => box, viewOf(box));
        if (atEnd || line) boxes.set(box, { line, at: box.scrollTop });
      }
    },
    hold() {
      for (const [box, kept] of boxes) {
        const word = kept.line?.find();
        if (word) box.scrollTop += topOf(word) - viewOf(box).top - kept.line.offset;
        else if (!kept.line) box.scrollTop = box.scrollHeight;
        kept.at = box.scrollTop;
      }
    },
  };

  if (typeof document !== 'undefined') {
    onTurn(boxHolder);
    globalThis.addEventListener?.('orientationchange', () => { for (const holder of holders) holder.start(); schedule(); });
    globalThis.addEventListener?.('resize', () => { if (timers.length) { holdAll(false); schedule(); } });
    for (const type of ['pointerdown', 'touchmove', 'wheel', 'keydown']) {
      globalThis.addEventListener?.(type, (ev) => { for (const box of boxes.keys()) if (type === 'keydown' || box.contains(ev.target)) boxes.delete(box); }, { capture: true, passive: true });
    }
  }

  Object.assign(globalThis.BoardUI, { readingLine, onTurn });
})();
