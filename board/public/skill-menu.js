// The skill menu: / and a letter at the start of a thread's reply or of New task lists the board's skills over the box
// (docs/adr/2026-12-24-0150-typing-a-slash-and-a-letter-lists-the-skills.md). BoardSkillMenu.wire(B, list) wires both
// boxes of a board's page; list() → {skills: names, descriptions: {name: words}} (GET /api/skills). The Hub page's New
// task has no board, so it wires none. Its rows are the Search field's (ui-card-links.js addHits), and popup.js shows it.
globalThis.BoardSkillMenu = (function () {
  const BOXES = '#askText, form[data-reply] textarea';
  // The tallest and widest the menu gets, in px.
  const MOST = 340;
  const WIDEST = 460;

  // The letters after a leading / up to the caret, lowercased: '' for a bare /, null once they are no skill's name
  // (ui-requests.js SKILL) or the caret is past that first word.
  const typedIn = (box) => /^\/((?:[a-z0-9][\w:-]*)?)$/i.exec(box.value.slice(0, box.selectionStart))?.[1].toLowerCase() ?? null;
  const shortName = (name) => name.slice(name.lastIndexOf(':') + 1);
  // The names that hold typed, best first: those that start with it, or whose part after "plugin:" does, then the rest,
  // each A to Z by that part.
  function matching(names, typed) {
    const starts = (name) => [name, shortName(name)].some((n) => n.toLowerCase().startsWith(typed));
    return names.filter((name) => name.toLowerCase().includes(typed))
      .sort((a, b) => Number(starts(b)) - Number(starts(a)) || shortName(a).localeCompare(shortName(b)) || a.localeCompare(b));
  }

  function wire(B, list) {
    const { esc, marked, addHits } = globalThis.BoardUI;
    // The list as asked for when the name was started, so an edited description shows the next time; its skills are null
    // until it answers, and stay so when it can't be read.
    let asked = null;
    // Closed by hand, until the next letter.
    let closed = false;
    // The open menu: {box, el, typed, hits, hot, at, tall, frame}, hits best first and hot the selected one's place in
    // them; at is where the box and the visible screen stood when it was placed, tall its height when last revealed.
    let shown = null;

    function hide() {
      if (!shown) return;
      const { el, frame } = shown;
      shown = null;
      cancelAnimationFrame(frame);
      globalThis.Popup.close(el);
      el.remove();
    }
    function where() {
      const { top, left, width, height } = shown.box.closest('.dz').getBoundingClientRect();
      const v = globalThis.visualViewport;
      return [top, left, width, height, v.offsetTop, v.offsetLeft, v.width, v.height].join();
    }
    // Over the box, or under it with less than two rows of room above.
    function place() {
      const { box, el } = shown;
      const over = box.closest('.dz');
      shown.at = where();
      el.style.width = `${Math.min(over.offsetWidth, WIDEST)}px`;
      const row = el.querySelector('.add-hit');
      const least = row ? 2 * parseFloat(getComputedStyle(row).minHeight) : el.scrollHeight;
      globalThis.Popup.open(el, over, { opener: box, over: true, least, most: MOST, onClose: () => { closed = true; hide(); } });
    }
    // A sheet sliding in, a keyboard's padding or a scroll moves the box with nothing popup.js hears, so while the menu
    // is open each frame looks where the box stands.
    function follow() {
      // A redraw of what holds the box took the menu with it.
      if (!shown.el.isConnected) { hide(); return; }
      if (where() !== shown.at) place();
      if (shown.el.clientHeight !== shown.tall) reveal();
      shown.frame = requestAnimationFrame(follow);
    }
    // The best match is the bottom row, next to the box.
    function draw() {
      const { el, typed, hits, hot } = shown;
      const row = (name, i) => {
        const about = i === hot && asked.descriptions?.[name];
        return { value: name, html: `<span class="add-name">/${marked(name, [typed])}${about ? `<span class="add-sub">${esc(about)}</span>` : ''}</span>` };
      };
      el.innerHTML = addHits({ hits: hits.map(row).reverse(), hot: hits.length - 1 - hot, note: hits.length ? '' : `No skill matches “${esc(typed)}”` });
      place();
      reveal();
    }
    // Scrolls the list to the selected row: the best match to the list's bottom, and a row taller than the list to its name.
    function reveal() {
      const { el, hot } = shown;
      shown.tall = el.clientHeight;
      if (hot === 0) el.scrollTop = el.scrollHeight;
      const row = el.querySelector('.hot')?.getBoundingClientRect();
      if (!row) return;
      const { top, bottom } = el.getBoundingClientRect();
      if (row.top < top) el.scrollTop -= top - row.top;
      else if (row.bottom > bottom) el.scrollTop += Math.min(row.bottom - bottom, row.top - top);
    }
    // Draws the menu for what box holds up to its caret, or hides it.
    function update(box) {
      const typed = document.activeElement === box ? typedIn(box) : null;
      if (typed === null) asked = null;
      else if (!asked) {
        const mine = { skills: null };
        asked = mine;
        list().then((answer) => {
          Object.assign(mine, answer);
          if (asked === mine && B.alive()) update(box);
        }, () => {});
      }
      if (!typed || closed || !asked.skills) { hide(); return; }
      if (shown?.box === box && shown.typed === typed) return;
      const opening = shown?.box !== box;
      if (opening) {
        hide();
        const el = document.createElement('div');
        el.className = 'skill-menu';
        el.setAttribute('role', 'listbox');
        el.setAttribute('aria-label', 'Skills');
        box.closest('.dz').append(el);
        shown = { box, el };
      }
      Object.assign(shown, { typed, hits: matching(asked.skills, typed), hot: 0 });
      draw();
      if (opening) follow();
    }
    // Puts "/name " in place of the first word, the caret after it and any words already there after the caret.
    function pick(name) {
      const { box } = shown;
      box.focus({ preventScroll: true });
      box.setSelectionRange(0, /^\/\S*[ \t]?/.exec(box.value)[0].length);
      globalThis.BoardDraftBox.insert(box, `/${name} `);
      box.dispatchEvent(new Event('input', { bubbles: true }));
    }

    B.on(B.root, 'input', (ev) => {
      if (!ev.target.matches(BOXES)) return;
      closed = false;
      update(ev.target);
    });
    for (const type of ['focusin', 'focusout']) B.on(B.root, type, (ev) => { if (ev.target.matches(BOXES)) update(ev.target); });
    B.on(document, 'selectionchange', () => { if (B.root.contains(document.activeElement) && document.activeElement.matches(BOXES)) update(document.activeElement); });
    // While it is open its keys come before the box's own, which send (popup.js takes Escape).
    B.on(B.root, 'keydown', (ev) => {
      if (!shown?.hits.length || ev.target !== shown.box || ev.isComposing || ev.metaKey || ev.ctrlKey || ev.altKey || ev.shiftKey) return;
      const { hits, hot } = shown;
      const step = { ArrowUp: 1, ArrowDown: -1 }[ev.key];
      if (!step && ev.key !== 'Enter' && ev.key !== 'Tab') return;
      ev.preventDefault();
      ev.stopPropagation();
      if (!step) { pick(hits[hot]); return; }
      shown.hot = (hot + step + hits.length) % hits.length;
      draw();
    }, { capture: true });
    // A press in the menu leaves the box its focus, and with it a phone's keyboard.
    B.on(B.root, 'mousedown', (ev) => { if (shown?.el.contains(ev.target)) ev.preventDefault(); });
    B.on(B.root, 'click', (ev) => {
      const row = shown?.el.contains(ev.target) && ev.target.closest('.add-hit');
      if (row) pick(row.dataset.addPick);
    });
    B.atUnmount(hide);
  }

  return { wire };
})();
