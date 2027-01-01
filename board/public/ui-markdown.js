// A small Markdown renderer for Notes (app-reader.js;docs/adr/2026-10-29-1639-a-full-plan-opens-as-a-page-on-the-site.md). Needs ui.js and ui-links.js.
(function () {
  const { esc, linkHtml, opensHere } = globalThis.BoardUI;
  // Raw HTML is escaped first, so a link's href can only break out through its scheme.
  const safeUrl = (u) => /^(https?:|mailto:)/i.test(u) || !/^[\w+.-]*:/.test(u);
  const WIDE_CELL = 80;
  const WIDER_CELL = 200;

  function inline(s) {
    return String(s).split(/(`[^`]*`)/).map((part, n) => (n % 2 ? `<code>${esc(part.slice(1, -1))}</code>` : esc(part)
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, url) => (safeUrl(url) ? `<a href="${url}"${opensHere(url) ? '' : ' target="_blank" rel="noopener"'}>${label}</a>` : m))
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*\w])\*(?!\s)([^*]+?)\*(?!\w)/g, '$1<em>$2</em>'))).join('');
  }

  const FENCE = /^\s*```/;
  const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
  const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
  const QUOTE = /^\s*>/;
  const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
  const TABLE_SEP = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
  // The date the board writes on a notes heading, or on a line of its own (lead-notes.mjs dateMarker).
  const STAMP = /\s*<!-- at (\d{4})-(\d\d)-(\d\d) (\d\d:\d\d) -->\s*$/;
  const STAMP_LINE = new RegExp(`^${STAMP.source}`);
  const cells = (line) => line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
  const startsTable = (lines, i) => lines[i].includes('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]);
  // A marker's date as it shows: today's as the time alone.
  /** @param {string[]} stamp */
  function dateWords([, year, month, day, time]) {
    const now = new Date();
    const today = now.getFullYear() === Number(year) && now.getMonth() + 1 === Number(month) && now.getDate() === Number(day);
    return today ? time : `${month}/${day} ${time}`;
  }
  // A heading's words, and its date drawn from its marker, '' with none.
  function titled(text) {
    const stamp = STAMP.exec(text);
    return stamp ? { title: text.slice(0, stamp.index), date: `<span class="note-date">${dateWords(stamp)}</span>` } : { title: text, date: '' };
  }
  const startsBlock = (lines, i) => STAMP_LINE.test(lines[i]) || FENCE.test(lines[i]) || HEADING.test(lines[i]) || RULE.test(lines[i]) || QUOTE.test(lines[i]) || ITEM.test(lines[i]) || startsTable(lines, i);

  // A fenced block, with the Copy button the click handler below answers.
  const codeBlock = (body) => `<div class="code-block"><button type="button" class="copy-code" data-copy-code>Copy</button><pre><code>${esc(body.join('\n'))}</code></pre></div>`;
  // The lines after an opening fence at lines[i], up to its closing fence; their indent under the opening fence is dropped.
  function fenceBody(lines, i) {
    const indent = /^\s*/.exec(lines[i])[0].length;
    const body = [];
    for (i++; i < lines.length && !FENCE.test(lines[i]); i++) body.push(lines[i].replace(new RegExp(`^\\s{0,${indent}}`), ''));
    return { body, next: i + 1 };
  }

  // links: a ui-links.js linkContext, to link the refs in the plan's text. breaks: a paragraph's single newline draws as
  // a <br>, for what was typed as a message (a thread's messages and replies, the New strip); a document's wrapped lines
  // join into one paragraph.
  function markdown(src, links = null, { breaks = false } = {}) {
    const lines = String(src ?? '').replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      let m;
      if (!line.trim()) { i++; continue; }
      if (FENCE.test(line)) {
        const fence = fenceBody(lines, i);
        i = fence.next;
        out.push(codeBlock(fence.body));
      } else if ((m = HEADING.exec(line))) {
        const { title, date } = titled(m[2]);
        out.push(`<h${m[1].length}>${date}${inline(title)}</h${m[1].length}>`);
        i++;
      } else if ((m = STAMP_LINE.exec(line))) {
        out.push(`<p class="note-date">${dateWords(m)}</p>`);
        i++;
      } else if (RULE.test(line)) {
        out.push('<hr>');
        i++;
      } else if (startsTable(lines, i)) {
        const head = cells(line);
        const rows = [];
        for (i += 2; i < lines.length && lines[i].trim() && lines[i].includes('|'); i++) rows.push(cells(lines[i]));
        const cell = (tag, c) => `<${tag}${c.length > WIDER_CELL ? ' class="wider"' : c.length > WIDE_CELL ? ' class="wide"' : ''}>${inline(c)}</${tag}>`;
        out.push(`<div class="md-table"><table><thead><tr>${head.map((c) => cell('th', c)).join('')}</tr></thead>`
          + `<tbody>${rows.map((r) => `<tr>${r.map((c) => cell('td', c)).join('')}</tr>`).join('')}</tbody></table></div>`);
      } else if (QUOTE.test(line)) {
        const body = [];
        for (; i < lines.length && QUOTE.test(lines[i]); i++) body.push(lines[i].replace(/^\s*>\s?/, ''));
        out.push(`<blockquote>${markdown(body.join('\n'), null, { breaks })}</blockquote>`);
      } else if ((m = ITEM.exec(line))) {
        const ordered = /\d/.test(m[2]);
        const base = m[1].length;
        const items = [];
        while (i < lines.length) {
          const it = ITEM.exec(lines[i]);
          if (it && (it[1].length > base || /\d/.test(it[2]) === ordered)) { items.push({ nested: it[1].length > base, text: it[3], blocks: [] }); i++; }
          else if (items.length && /^\s{2,}```/.test(lines[i])) { const fence = fenceBody(lines, i); items[items.length - 1].blocks.push(codeBlock(fence.body)); i = fence.next; }
          else if (items.length && lines[i].trim() && /^\s{2,}/.test(lines[i])) { items[items.length - 1].text += ` ${lines[i].trim()}`; i++; }
          else break;
        }
        const tag = ordered ? 'ol' : 'ul';
        out.push(`<${tag}>${items.map((it) => `<li${it.nested ? ' class="nested"' : ''}>${inline(it.text)}${it.blocks.join('')}</li>`).join('')}</${tag}>`);
      } else {
        const body = [];
        for (; i < lines.length && lines[i].trim() && !startsBlock(lines, i); i++) body.push(lines[i].trim());
        out.push(`<p>${breaks ? body.map(inline).join('<br>') : inline(body.join(' '))}</p>`);
      }
    }
    const html = out.join('\n');
    return links ? linkHtml(html, links) : html;
  }

  // An agent's message as its thread draws it, each section (ui-enums.js messageParts) a fold, closed until it is tapped and
  // known by key, its message's own, and its place there. Show more goes by what is outside them (ui.js cutOutside).
  function messageMarkdown(src, links, key) {
    const chevron = globalThis.BoardUI.iconText('chevron', 'current', '');
    const html = globalThis.BoardUI.messageParts(src).parts.map(({ title, text }, place) => {
      const body = markdown(text, null, { breaks: true });
      return title ? `<details class="msg-section msg-fold" data-key="${esc(`section ${key} ${place}`)}"><summary><span class="mark">${chevron}</span><span>${inline(title)}</span></summary><div class="msg-fold-body">${body}</div></details>` : body;
    }).join('\n');
    return links ? linkHtml(html, links) : html;
  }

  // Cuts text, the clamp of a message with sections (ui.js fitClamp), by height: under the last of its clamp's lines
  // outside the sections, which no browser's line clamp leaves out the same way. open: the reader expanded it.
  function cutOutside(text, open) {
    text.style.maxHeight = '';
    if (open) return;
    const boxes = [];
    const range = document.createRange();
    const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const words = walker.currentNode;
      if (!words.nodeValue.trim() || words.parentElement.closest('.msg-section')) continue;
      range.selectNodeContents(words);
      boxes.push(...range.getClientRects());
    }
    // Boxes side by side, such as a bold word's or a table row's, are one line.
    const bottoms = [];
    for (const { top, bottom } of boxes.sort((a, b) => a.top - b.top)) {
      if (top < bottoms.at(-1) - 4) bottoms.push(Math.max(bottoms.pop(), bottom)); else bottoms.push(bottom);
    }
    const lines = Number(text.style.webkitLineClamp);
    if (bottoms.length > lines) text.style.maxHeight = `${Math.ceil(bottoms[lines - 1] - text.getBoundingClientRect().top)}px`;
  }

  // A task's notes as {head, parts}: a part is a section that folds, {level, text, body}, or, under the board's Working
  // notes heading (lead-notes.mjs LED), that heading's {group} and the {loose} lines before its first section. Led notes
  // fold at each ## and at each ### under Working notes, others at each ##; a deeper heading stays in its section.
  function sections(src) {
    const head = [];
    const parts = [];
    let into = head;
    let fenced = false;
    let grouped = false;
    for (const line of String(src ?? '').replace(/\r\n?/g, '\n').split('\n')) {
      if (FENCE.test(line)) fenced = !fenced;
      const m = fenced ? null : /^(##|###) (.*)$/.exec(line);
      if (!m || (m[1] === '###' && !grouped)) { into.push(line); continue; }
      if (m[1] === '##') grouped = m[2] === 'Working notes';
      if (m[1] === '##' && grouped) {
        const loose = { loose: [] };
        parts.push({ group: m[2] }, loose);
        into = loose.loose;
      } else {
        const section = { level: m[1].length, text: m[2], body: [] };
        parts.push(section);
        into = section.body;
      }
    }
    return { head, parts };
  }
  // A task's notes, each section a fold (showFolds says which are open), its date at the right of its heading. A fold is
  // named by its heading without the marker, and which of that name it is.
  function notesMarkdown(src, links = null) {
    const { head, parts } = sections(src);
    const chevron = globalThis.BoardUI.iconText('chevron', 'current', '');
    const many = parts.filter((p) => p.body).length > 3;
    const named = new Map();
    const html = parts.map((p) => {
      if (p.group) return `<div class="note-group"><h2>${esc(p.group)}</h2>${many ? '<button type="button" class="note-all" data-reader="folds">Expand all</button>' : ''}</div>`;
      if (p.loose) return markdown(p.loose.join('\n'));
      const { title, date } = titled(p.text);
      const nth = named.get(title) ?? 0;
      named.set(title, nth + 1);
      return `<details class="note-fold" data-section="${esc(`${nth} ${title}`)}"><summary><span class="mark">${chevron}</span><h${p.level}>${inline(title)}</h${p.level}>${date}</summary><div class="note-body">${markdown(p.body.join('\n'))}</div></details>`;
    });
    const all = [markdown(head.join('\n')), ...html].join('\n');
    return links ? linkHtml(all, links) : all;
  }

  // Which folds of each task's notes are open, for as long as the page lasts: by the task, then by the fold's name.
  const keptFolds = new Map();
  const drawnFolds = new WeakMap();
  const noteFolds = (root) => [...root.querySelectorAll('details.note-fold')];
  function labelFolds(root) {
    const button = root.querySelector('.note-all');
    if (button) button.textContent = noteFolds(root).every((d) => d.open) ? 'Collapse all' : 'Expand all';
  }
  // A notes fold is recorded here (ui.js foldKind); a tap, and the browser's find, reach it through setFold.
  globalThis.BoardUI.foldKind({
    has: (d) => drawnFolds.has(d),
    isOpen: (d) => drawnFolds.get(d).kept.get(d.dataset.section),
    save: (d, open) => {
      const { root, kept } = drawnFolds.get(d);
      kept.set(d.dataset.section, open);
      labelFolds(root);
    },
  });
  // Opens the folds drawn under root as the task's were left. A task drawn first opens its newest section, the last, or
  // every one of three or fewer; a section new since opens.
  function showFolds(root, task) {
    const folds = noteFolds(root);
    if (!folds.length) return;
    const first = !keptFolds.has(task);
    const kept = keptFolds.get(task) ?? new Map();
    keptFolds.set(task, kept);
    for (const d of folds) drawnFolds.set(d, { root, kept });
    folds.forEach((d, i) => {
      const name = d.dataset.section;
      globalThis.BoardUI.setFold(d, kept.get(name) ?? (!first || folds.length <= 3 || i === folds.length - 1));
    });
  }
  // Expand all, or with every fold open Collapse all.
  function toggleFolds(root) {
    const open = !noteFolds(root).every((d) => d.open);
    for (const d of noteFolds(root)) globalThis.BoardUI.setFold(d, open);
  }

  // One handler for every page that draws markdown. clipboard needs a secure context; on plain http the block's text is selected to copy by hand.
  globalThis.document?.addEventListener('click', async (ev) => {
    const button = ev.target.closest?.('[data-copy-code]');
    if (!button) return;
    const code = button.parentElement.querySelector('code');
    try {
      await navigator.clipboard.writeText(code.textContent);
      button.textContent = 'Copied';
      setTimeout(() => { button.textContent = 'Copy'; }, 1500);
    } catch {
      getSelection().selectAllChildren(code);
    }
  });

  Object.assign(globalThis.BoardUI, { markdown, messageMarkdown, cutOutside, notesMarkdown, showFolds, toggleFolds });
})();
