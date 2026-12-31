// Renderers the board's pages share, and the base the other ui-*.js files add to BoardUI. Each returns an HTML
// string and touches no DOM or storage: ui.test.mjs runs these files in node:vm, where neither exists. Load this first.
// fetchJSON is the side pages' one way to read the board's API.
(function () {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const record = (records, key) => (Object.hasOwn(records || {}, key) ? records[key] : undefined);
  // A time as "2:28 pm" today and "11/13, 2:28 pm" on another day; `now` is injectable.
  const time = (iso, now = new Date()) => {
    const d = new Date(iso);
    const at = clock(d);
    return d.toDateString() === now.toDateString() ? at : `${d.toLocaleDateString([], { month: 'numeric', day: 'numeric' })}, ${at}`;
  };
  const ago = (iso) => {
    if (!iso) return '';
    const s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (s < 60) return 'just now';
    if (s < 3600) return Math.round(s / 60) + 'm ago';
    if (s < 86400) return Math.round(s / 3600) + 'h ago';
    return Math.round(s / 86400) + 'd ago';
  };
  // How long ago a card's status was first set, as its status line ends: "just now", "14m", "3h", "2d"
  // (docs/adr/2026-11-04-2300-each-lane-is-a-queue-for-the-orchestrator.md).
  const lasted = (iso) => ago(iso).replace(/ ago$/, '');
  const since = (iso) => {
    const s = (Date.now() - new Date(iso).getTime()) / 1000;
    return s < 60 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' d ago';
  };
  const clock = (d) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(/\s?([AP]M)$/i, (_, m) => ` ${m.toLowerCase()}`);
  // "ETA about 4:30 pm", with the day when it isn't today.
  function etaLine(iso, now = new Date()) {
    const d = new Date(iso);
    const day = d.toDateString() === now.toDateString() ? '' : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, `;
    return `ETA about ${day}${clock(d)}`;
  }
  // A card's last line: the time only today, with the day before today, and with the year too past 365 days.
  function cardTime(iso, now = new Date()) {
    const d = new Date(iso);
    const at = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    if (d.toDateString() === now.toDateString()) return at;
    const day = d.toLocaleDateString([], { month: 'numeric', day: 'numeric', ...(now - d > 365 * 86400000 ? { year: 'numeric' } : {}) });
    return `${day}, ${at}`;
  }
  // A reply as HTML with its refs linked: a markdown reply drawn by ui-markdown.js, which, like ui-links.js, loads after
  // this file, a single newline kept as a line break as in a thread message; an older HTML one as written. Its box takes
  // class md for a markdown reply's compact styles. Its images follow its words.
  const replyBody = (reply, links) => (reply.md ? globalThis.BoardUI.markdown(reply.md, links, { breaks: true })
    : globalThis.BoardUI.linkHtml(reply.html ?? esc(JSON.stringify(reply.json)), links)) + attachments(reply.files);

  // Attachments are uploads from POST /api/upload: {name, url, path, type, size}. Only uploads/ URLs become links.
  const uploadUrl = (f) => (/^uploads\/[\w.-]+$/.test(f.url || '') ? f.url : null);
  const isImage = (f) => /^image\//.test(f.type || '');
  // The uploads among files that attachments draws as pictures, by URL.
  const pictureUrls = (files) => (files || []).filter((f) => isImage(f) && uploadUrl(f)).map(uploadUrl);
  function attachments(files) {
    if (!files?.length) return '';
    return `<div class="files">${files.map((f) => {
      const url = uploadUrl(f);
      if (!url) return `<span class="file-link">${esc(f.name)}</span>`;
      return isImage(f)
        ? `<a class="file-thumb" href="${esc(url)}" target="_blank" rel="noopener" title="${esc(f.name)}"><img src="${esc(url)}" alt="${esc(f.name)}" loading="lazy"></a>`
        : `<a class="file-link" href="${esc(url)}" target="_blank" rel="noopener">${esc(f.name)}</a>`;
    }).join('')}</div>`;
  }
  const CLIP = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>';
  const attachButton = () => `<label class="attach" title="Attach files"><input type="file" multiple data-attach aria-label="Attach files">${CLIP}</label>`;
  // A composer's text box with its attach button inside at the bottom right, which attach.js outlines
  // with Drop to attach while files are dragged over the composer. Its Paste chip sits at the bottom left, and threads.css
  // shows it only while the box is empty (its placeholder showing); attach.js pastes the clipboard on a tap.
  const dropZone = (textarea) => `<div class="dz">${textarea}<button type="button" class="paste-chip" data-paste>Paste</button>${attachButton()}<div class="dz-hint" aria-hidden="true">Drop to attach</div></div>`;
  // docs/adr/2026-11-04-2343-each-text-box-sends-its-intent-from-a-key.md
  // docs/adr/2026-12-21-0400-enter-sends-and-shift-enter-adds-a-line.md
  // A composer's send buttons: the one with nth 0 presses on ↵ and the one with nth 1, where there is one, on ⌥↵
  // (Alt+↵ off a Mac), wherever each sits in the row, each with its key as a small gray hint that threads.css shows only
  // where there is a keyboard and room.
  // tone is its class: primary for the nth 0 one unless given, as resolves on the Send or Reply that clears Action needed.
  // key is its hint where it takes another: the questions sheet's Send, which sends all, is SEND_ALL_KEYS.
  const MAC = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform || globalThis.navigator?.userAgent || '');
  const SEND_KEYS = ['↵', MAC ? '⌥↵' : 'Alt+↵'];
  const SEND_ALL_KEYS = [MAC ? '⌘' : 'Ctrl', '↵'];
  const SEND_ALL_HINT = SEND_ALL_KEYS.join(MAC ? '' : '+');
  const sendButton = (label, nth, attrs = '', tone = nth === 0 ? 'primary' : '', key = SEND_KEYS[nth]) => `<button type="submit"${tone ? ` class="${tone}"` : ''} data-nth="${nth}"${attrs}>${esc(label)}<span class="key-hint" aria-hidden="true">${key}</span></button>`;
  // Which send button, by nth, an Enter keydown presses, or -1. A plain Enter sends only where there is a keyboard:
  // elsewhere Return adds a line. Safari reports the Enter that ends an IME composition as keyCode 229.
  const sendNth = (ev) => {
    if (ev.key !== 'Enter' || ev.isComposing || ev.keyCode === 229) return -1;
    if (ev.metaKey || ev.ctrlKey) return ev.altKey ? -1 : 0;
    if (ev.altKey) return 1;
    return !ev.shiftKey && !ev.repeat && globalThis.matchMedia?.('(hover: hover) and (pointer: fine)').matches ? 0 : -1;
  };
  // The send button an Enter keydown in form's box presses, or null.
  const keyedSend = (ev, form) => {
    const nth = sendNth(ev);
    return nth < 0 ? null : form.querySelector(`button[type="submit"][data-nth="${nth}"]`);
  };
  const icon = (body, size = 18, attrs = '') => `<svg${attrs} width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  // An SVG, not ↗: iOS Safari can draw ↗ as an emoji tile even with U+FE0E.
  const LINK_ARROW = icon('<path d="M7 17 17 7"/><path d="M7 7h10v10"/>', '1em', ' class="link-arrow" style="vertical-align:-0.125em"');
  // Escaped text with each ↗ (and a trailing U+FE0E) drawn as LINK_ARROW; for owner-facing text, never an attribute.
  const escText = (s) => esc(s).replace(/\u2197\uFE0E?/g, LINK_ARROW);
  // docs/adr/2026-11-16-0630-the-request-row-is-outlined-buttons-spread-with-key-hints.md
  // The request row's words: Grill, Prototype and Visual, small outlined
  // buttons spread evenly, each with its Alt+letter (⌥ on a Mac) as a faint hint at the right where threads.css shows
  // key hints. A thread's reply box, each open question and the New task box draw the row through requestRow.
  const REQUEST_KEYS = { KeyP: 'data-proto', KeyG: 'data-grill', KeyV: 'data-visual' };
  const ALT = MAC ? '⌥' : 'Alt+';
  const requestButton = (attr, word, letter, label, extra = '') => `<button type="button" class="req" ${attr}${extra} aria-label="${esc(label)}" title="${esc(label)}"><span class="req-word">${word}</span><span class="key-hint" aria-hidden="true">${ALT}${letter}</span></button>`;
  // A question's Prototype asks for one instead of the pick; a thread's and the New task's ask for prototypes.
  const protoButton = (id, { label = 'Ask for prototypes' } = {}) => requestButton(`data-proto="${esc(id)}"`, 'Prototype', 'P', label);
  const grillButton = (id) => requestButton(`data-grill="${esc(id)}"`, 'Grill', 'G', 'Ask for a grill');
  // The visual: the orchestrator's answer drawn, an image or a page in the thread (app-threads.js;
  // [Any agent delivers a page, and Visual asks the orchestrator to show it](../../docs/adr/2026-12-25-2200-any-agent-delivers-a-page-and-visual-asks-the-orchestrator-to-show-it.md)).
  const visualButton = (id) => requestButton(`data-visual="${esc(id)}"`, 'Visual', 'V', 'Ask for a visual');
  const REQUEST_BUTTON = 'button.req';
  // docs/adr/2026-11-15-0730-each-question-has-the-threads-request-row.md
  // The request row, one helper for a thread's reply box, each open question and the New
  // task box: only the words, spread across; the attach icon is inside the text box (dropZone).
  const requestRow = (id, { protoLabel } = {}) =>
    `<span class="request-row">${grillButton(id) + protoButton(id, protoLabel ? { label: protoLabel } : {}) + visualButton(id)}</span>`;
  // The request words belong to a card in New or Todo; from In Progress on its rows keep only attach and send. A
  // card the board hasn't read yet shows them.
  const requestShown = (item) => !item?.lane || item.isNew || item.lane === 'todo';
  // The request button an Alt+letter keydown presses within scope, or null.
  const keyedRequest = (ev, scope) => {
    const attr = ev.altKey && !ev.metaKey && !ev.ctrlKey && !ev.isComposing ? REQUEST_KEYS[ev.code] : null;
    const button = attr && scope?.querySelector(`button[${attr}]`);
    return button && !button.disabled ? button : null;
  };
  // A question's request in the board's words (domain.mjs actionText): "Question N · <question>", then the pick as
  // "→ <id>. <label>" and the note as "→ <note>", each when there is one.
  const requestWords = ({ number, question, options = [], choice, note }) => {
    const picked = options.find((o) => o.id === choice);
    return [`Question ${number} · ${question}`, picked && `${picked.id}. ${picked.label}`, note].filter(Boolean).join('\n→ ');
  };
  // The request a row's button asks for: prototype, or the flag its attribute names.
  const requestOf = (button) => (button.hasAttribute('data-proto') ? 'prototype' : ['grill', 'visual'].find((flag) => button.hasAttribute(`data-${flag}`)));
  // docs/adr/2026-12-22-0015-a-slash-name-runs-a-claude-code-skill-beside-the-work.md
  // The skill a box's typed words start with (ui-requests.js skillIn), its tapped button waiting while list() answers:
  // {skill, text}, null for none, or undefined, which sends nothing, once toast has said why or while a check runs.
  const boxSkill = async (button, typed, list, toast) => {
    if (!typed.trim().startsWith('/')) return null;
    if (button.classList.contains('tap-waiting')) return undefined;
    try { return await waitOn(button, globalThis.BoardUI.skillIn(typed, list)); } catch (e) { toast(e.reason); return undefined; }
  };
  // docs/adr/2026-11-04-2130-a-button-tap-is-a-status-line-or-a-message-footer.md
  // A thread status line's leading mark, its icon or dot centred in one fixed box so every line's text starts at the
  // same place: a command line's icon by its words (domain.mjs COMMANDS: the request's eye, fire or image, Start's
  // code brackets, Block's barred circle, Unblock's play, Done's circled check), Reply's arrow, answers' check, a Questions added line's plain question mark, a builder's dot.
  // Each is ui-icon-text.js's shape in the line's own colour (iconText 'current').
  const shape = (name) => globalThis.BoardUI.iconText(name, 'current', '');
  const MARK_ICONS = {
    'Prototype requested': shape('eye'),
    'Grill requested': shape('flame'),
    'Visual requested': shape('image'),
    'Reader requested': shape('search'), 'Reader started': shape('search'), report: shape('search'),
    'Prototype started': shape('eye'),
    'Grill started': shape('flame'),
    'Visual started': shape('image'),
    // Lines from before the reader.
    'Review requested': shape('search'), 'Research requested': shape('search'),
    'Review started': shape('search'), 'Research started': shape('search'),
    'Re-ask requested': shape('retry'),
    // Request lines written while the visual was named artifact keep their words.
    'Artifact requested': shape('image'), 'Artifact started': shape('image'),
    visual: shape('image'),
    prototype: shape('eye'),
    'ask-link': shape('arrow'),
    move: shape('move'),
    'Marked as discussing': shape('chat'), 'Cancelled Start': shape('chat'),
    // The board's hub lines (board/hub-lines.mjs BUILD) still draw as "Implementation requested", with staging's icon.
    'Marked as staged': shape('code'),
    'Implementation requested': shape('code'),
    'Marked as ready': shape('flag'),
    Held: shape('pause'),
    Resumed: shape('play'), Unblocked: shape('play'),
    // The board's status lines (board/hub-lines.mjs): a block's circle with a bar, a fault's warning triangle.
    Blocked: shape('blocked'), 'Blocked by': shape('blocked'), Unblocks: shape('blocked'),
    // docs/adr/2026-12-04-2330-the-owner-adds-and-removes-blockers-by-hand.md: the owner's blocker or condition, put on or taken off.
    'Removed blocker': shape('blocked'), 'No longer blocks': shape('blocked'), 'Blocked until': shape('blocked'), 'Cleared blocked until': shape('play'),
    Fault: shape('warn'),
    'Related to': shape('link'), 'Unrelated from': shape('link'), 'Follow-up': shape('link'), 'Follow-up of': shape('link'), Filed: shape('arrow'), 'Created ticket': shape('created'), 'Created from': shape('created'),
    'Marked done': shape('circle-check'),
    Reopened: shape('reopen'),
    // The record of a tap that writes no line of its own otherwise (domain.mjs COMMANDS).
    'Bumped to top of lane': shape('move'), Unbumped: shape('move'), 'Force run on': shape('bolt'), 'Force run off': shape('bolt'), 'Merge requested': shape('move'), 'Marked ready': shape('flag'),
    'Build started': shape('play'), 'Build killed': shape('pause'),
    // The words of the lines stored before a task's run was called its build.
    'Serve started': shape('play'), 'Serve killed': shape('pause'),
    'Ran the script': shape('play'), 'Declined the script': shape('x'),
    'Recommended reply cleared': shape('check'), 'Dismissed the recommended reply': shape('x'),
    Tagged: shape('tag'), Untagged: shape('tag'), 'Archived tag': shape('tag'), 'Restored tag': shape('tag'),
    'Added reviewer': shape('person'), 'Removed reviewer': shape('person'),
    Reminder: shape('bell'), 'Bell on': shape('bell'), 'Bell off': shape('bell'),
    Reply: shape('reply'),
    Start: shape('code'),
    'answers submitted': shape('check'),
    'judgment calls': shape('chevron'),
    'status lines': shape('chevron'),
    questions: shape('question'),
  };
  const mark = (inner = '') => `<span class="mark" aria-hidden="true">${inner}</span>`;
  const statusMark = (words) => mark(MARK_ICONS[words] || '');
  // A working dot beats on every pulse's one clock; an agent's dot is still. Both take their line's colour.
  const WORKING_DOT = globalThis.BoardUI.iconText('pulse', 'current', '');
  const AGENT_DOT = globalThis.BoardUI.iconText('dot', 'current', '');
  // Every paused status, whatever its place, is this one class (base.css .paused); the server says what is held.
  const PAUSED = '<span class="paused">paused</span>';
  // html is markup the caller has escaped; href, title and attrs values are escaped here.
  const BADGE_TONES = Object.freeze(['quiet', 'normal', 'notice', 'danger', 'ready', 'merged']);
  function badge(tone, html, { href, title, button = false, cls = '', attrs = {} } = {}) {
    if (!BADGE_TONES.includes(tone)) throw new Error(`unknown badge tone: ${tone}`);
    const extra = Object.entries({ href, title, ...attrs }).filter(([, v]) => v != null).map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
    const tag = button ? 'button' : href == null ? 'span' : 'a';
    return `<${tag} class="chip tone-${tone}${cls && ` ${cls}`}"${extra}>${html}</${tag}>`;
  }
  // A composer's files before sending (attach.js): {id, name, type, preview, status: uploading|done|error, progress (0–1),
  // error, final, tries}. One that failed goes again by itself, reading retrying until it is up, and a tap tries it now;
  // a final one ("Over 20 MB", or lost in a reload) says why, since no try can change it.
  const uploadBar = (p) => (p.status === 'uploading' ? `<span class="pbar" role="progressbar" aria-label="Uploading ${esc(p.name)}" aria-valuenow="${Math.round((p.progress || 0) * 100)}"><span style="width:${Math.max(4, Math.round((p.progress || 0) * 100))}%"></span></span>` : '');
  const unattach = (p) => `<button type="button" class="unattach" data-unattach="${esc(p.id)}" aria-label="Remove ${esc(p.name)}">✕</button>`;
  const pendingFiles = (list) => list.map((p) => {
    const retry = Boolean(p.tries) && p.status !== 'done' && !p.final;
    const title = retry ? `${p.name}: not attached yet, retrying` : p.status === 'error' ? `${p.name}: ${p.error}, remove it` : p.name;
    return `<span class="pfile ${esc(p.status)}${retry ? ' retry' : ''}" title="${esc(title)}"${retry ? ` data-retry="${esc(p.id)}"` : ''}>
      ${isImage(p) && p.preview ? `<img src="${esc(p.preview)}" alt="${esc(p.name)}">` : `<span class="pname">${esc(p.name)}</span>`}
      ${uploadBar(p)}
      ${retry || p.status === 'error' ? `<span class="perr">${esc(retry ? 'retrying…' : p.error)}</span>` : ''}
      ${unattach(p)}</span>`;
  }).join('');
  // docs/adr/2026-11-15-0040-a-new-tasks-media-shows-as-thumbnails-and-sends-atomically.md
  // A New task's files on its strip row while the page sends it (ui-cards.js newEntry), the same list as pendingFiles,
  // drawn as attachments draws sent files: a thumbnail for an image, a chip for another file. One uploading is dimmed
  // under its progress bar; one that failed is marked with why and an X to remove it. The send's own retry
  // uploads again what failed (app-sends.js filesUp).
  const uploadTiles = (list) => `<div class="files">${list.map((p) => {
    const failed = p.status === 'error' ? `<span class="perr">${esc(p.error || 'Upload failed')}</span>${unattach(p)}` : '';
    const title = p.status === 'error' ? `${p.name}: ${p.error || 'Upload failed'}` : p.name;
    return isImage(p) && p.preview
      ? `<span class="file-thumb ${esc(p.status)}" title="${esc(title)}"><img src="${esc(p.preview)}" alt="${esc(p.name)}">${uploadBar(p)}${failed}</span>`
      : `<span class="file-link ${esc(p.status)}" title="${esc(title)}">${esc(p.name)}${uploadBar(p)}${failed}</span>`;
  }).join('')}</div>`;
  // A sent message's files, or, while the page still sends it (an outbox entry's uploads {box, list}, or a list of them
  // for an answer set's boxes), each box's tiles inside the [data-uploads] wrapper attach.js's X reads.
  const sentFiles = (files, uploads) => (uploads ? [].concat(uploads).map((u) => `<div data-uploads="${esc(u.box)}">${uploadTiles(u.list)}</div>`).join('') : attachments(files));

  // Replacing innerHTML would close every <details> inside, collapsing what the reader had open, and replace the field
  // being typed in, dropping its text, cursor and focus, and on iOS the keyboard. So setHTML patches el in place: a
  // node stays when the new markup has one of its tag at its place, and an element with a key (keyOf) stays wherever
  // under el it was, so a card that moves lanes keeps its open thread. An unkeyed element with data- attributes
  // (controlOf) stays only for a new child of the same parent with its tag and its data- attributes, so a tap that
  // repaints its own container never turns the tapped button into another control for the listeners still to run
  // (docs/adr/2026-12-21-1535-a-repaint-never-turns-one-control-into-another.md); a script that marks an element setHTML
  // draws therefore uses a class, never a data- attribute. A textarea keeps what was typed in it, and an
  // element matching opts.keep stays as it is, for markup another part paints. The focused field keeps its focus when
  // its card moves (focusSafe). setHTML skips an unchanged rebuild, and reopens each <details> the reader left open
  // (openFolds). A lane ([data-lane]) stays out: its markup says whether it is open.
  const lastHtml = new WeakMap();

  // docs/adr/2026-12-30-2155-a-fold-opens-and-closes-in-one-step.md
  // setFold opens or closes a fold (<details>) and records it in one step, so no redraw finds the two apart. A view
  // records its own by foldKind({has(d), isOpen(d), save(d, open)}) → off; openFolds holds any other, page-wide, by its
  // board, its owning [data-key] and summary text (a card by its key alone).
  const openFolds = new Set();
  const foldKey = (d) => `${d.closest('[data-site]')?.dataset.site || ''}|${d.matches('[data-key]') ? d.dataset.key : `${d.closest('[data-key]')?.dataset.key || ''}|${(d.querySelector(':scope > summary')?.textContent || '').trim()}`}`;
  const anyFold = { isOpen: (d) => openFolds.has(foldKey(d)), save: (d, open) => openFolds[open ? 'add' : 'delete'](foldKey(d)) };
  const foldKinds = new Set();
  const kindOf = (d) => [...foldKinds].find((kind) => kind.has(d)) || anyFold;
  const foldKind = (kind) => { foldKinds.add(kind); return () => foldKinds.delete(kind); };
  function setFold(d, open) { d.open = open; kindOf(d).save(d, open); }
  // A tap or key on a summary that no other listener took.
  globalThis.document?.addEventListener('click', (ev) => {
    const summary = ev.target.closest?.('summary, a, button, input, select, textarea, label');
    if (ev.defaultPrevented || !summary?.matches('summary')) return;
    ev.preventDefault();
    setFold(summary.parentElement, !summary.parentElement.open);
  });
  // They differ only when the browser opened it, as find in page does.
  globalThis.document?.addEventListener('toggle', (/** @type {any} */ { target: d }) => { if (d.tagName === 'DETAILS' && d.open !== kindOf(d).isOpen(d)) setFold(d, d.open); }, true);

  const KEYS = ['id', 'data-thread', 'data-event','data-lane', 'data-fold', 'data-new'];
  function keyOf(n) {
    if (n.nodeType !== 1) return null;
    if (n.tagName === 'DETAILS' && n.hasAttribute('data-key')) return `DETAILS|${n.getAttribute('data-key')}`;
    const a = KEYS.find((k) => n.hasAttribute(k));
    return a ? `${n.tagName}|${a}=${n.getAttribute(a)}` : null;
  }
  function keyedUnder(el, keep) {
    const keyed = new Map();
    const walk = (p) => {
      for (const c of p.children) {
        const k = keyOf(c);
        if (k && !keyed.has(k)) keyed.set(k, c);
        if (!(keep && c.matches(keep))) walk(c);
      }
    };
    walk(el);
    return keyed;
  }
  const holdsFocus = (n) => n.contains(document.activeElement);
  // insertBefore blurs the node it moves, and on iOS closes the keyboard; moveBefore keeps its focus, but moves only
  // between connected nodes.
  function move(parent, n, ref) {
    if (parent.moveBefore && n.isConnected && parent.isConnected) parent.moveBefore(n, ref);
    else parent.insertBefore(n, ref);
  }
  // Without moveBefore, the focused field's ancestors under el never move: each is patched into the node at the same
  // depth on the path to the field's nearest keyed ancestor in the new markup, so a card that changes lanes takes over
  // the old lane's node. → Map from each new markup node on that path to the old node it patches; empty when the
  // paths' depths or tags differ, and app-core.js keepFocus refocuses the field after the move.
  function focusSafe(el, next, keyed) {
    const pins = new Map();
    const a = document.activeElement;
    if (el.moveBefore || !a || a === el || !el.contains(a)) return pins;
    const olds = [];
    for (let n = a; n !== el; n = n.parentNode) olds.unshift(n);
    for (let i = olds.length - 1; i >= 0; i--) {
      const k = keyOf(olds[i]);
      const found = k && [...next.querySelectorAll('*')].find((d) => keyOf(d) === k);
      if (!found) continue;
      const news = [];
      for (let n = found; n !== next; n = n.parentNode) news.unshift(n);
      if (news.length !== i + 1 || news.some((n, j) => n.tagName !== olds[j].tagName)) return pins;
      news.forEach((n, j) => { pins.set(n, olds[j]); keyed.delete(keyOf(olds[j])); });
      return pins;
    }
    return pins;
  }
  // ctx: {keyed, keep, pins, pinned}, pinned being the old nodes in pins, which only their own new node takes.
  function patchNode(old, next, ctx) {
    if (old.nodeType !== 1) { if (old.nodeValue !== next.nodeValue) old.nodeValue = next.nodeValue; return; }
    if (ctx.keep && old.matches(ctx.keep)) return;
    for (const { name } of [...old.attributes]) if (!next.hasAttribute(name)) old.removeAttribute(name);
    for (const { name, value } of [...next.attributes]) if (old.getAttribute(name) !== value) old.setAttribute(name, value);
    if (old.tagName !== 'TEXTAREA') patchChildren(old, next, ctx);
  }
  // An unkeyed element's tag and data- attributes, or null when it has a key or no data- attribute.
  function controlOf(n) {
    if (n.nodeType !== 1) return null;
    const data = n.getAttributeNames().filter((name) => name.startsWith('data-'));
    return data.length && !keyOf(n) ? JSON.stringify([n.tagName, ...data.sort().map((name) => [name, n.getAttribute(name)])]) : null;
  }
  // → {same, gone, controls}: same maps each new child that is a control (controlOf) to the old child that is the same
  // one, in order; gone is the old controls with no such new child; controls is every control among both.
  function matchControls(parent, next, { pins, pinned }) {
    const olds = new Map();
    const same = new Map();
    const controls = new Set();
    for (let c = parent.firstChild; c; c = c.nextSibling) {
      const id = controlOf(c);
      if (!id) continue;
      controls.add(c);
      if (pinned.has(c)) continue;
      if (olds.has(id)) olds.get(id).push(c); else olds.set(id, [c]);
    }
    for (let n = next.firstChild; n; n = n.nextSibling) {
      const id = controlOf(n);
      if (!id) continue;
      controls.add(n);
      const old = !pins.has(n) && olds.get(id)?.shift();
      if (old) same.set(n, old);
    }
    return { same, gone: new Set([...olds.values()].flat()), controls };
  }
  function patchChildren(parent, next, ctx) {
    const { keyed, pins, pinned } = ctx;
    const { same, gone, controls } = matchControls(parent, next, ctx);
    let cur = parent.firstChild;
    for (const n of [...next.childNodes]) {
      while (gone.has(cur)) cur = cur.nextSibling;
      const k = keyOf(n);
      let match = pins.get(n) || same.get(n) || null;
      if (!match && k) {
        match = keyed.get(k) || null;
        if (match?.contains(parent)) match = null;
        if (match) keyed.delete(k);
      } else if (!match && cur && !keyOf(cur) && !controls.has(cur) && !controls.has(n) &&!pinned.has(cur) && cur.nodeName === n.nodeName) match = cur;
      if (!match) {
        parent.insertBefore(n, cur);
        if (n.nodeType === 1) {
          for (const d of n.querySelectorAll('*')) {
            const dk = n.contains(d) && keyOf(d);
            const old = dk && keyed.get(dk);
            if (!old || old.contains(n)) continue;
            keyed.delete(dk);
            move(d.parentNode, old, d);
            d.remove();
            patchNode(old, d, ctx);
          }
        }
        continue;
      }
      if (match === cur) cur = cur.nextSibling;
      else if (match.parentNode === parent && holdsFocus(match)) {
        // Moving the node that holds focus would blur it, so the siblings before it leave instead.
        while (cur !== match) { const after = cur.nextSibling; cur.remove(); cur = after; }
        cur = match.nextSibling;
      } else move(parent, match, cur);
      patchNode(match, n, ctx);
    }
    while (cur) { const after = cur.nextSibling; cur.remove(); cur = after; }
    // Last, since a keyed element inside one may still have moved out.
    for (const c of gone) c.remove();
  }
  function setHTML(el, html, { keep = null } = {}) {
    if (lastHtml.get(el) === html) return false;
    if (!el.firstChild) el.innerHTML = html;
    else {
      const t = document.createElement('template');
      t.innerHTML = html;
      const keyed = keyedUnder(el, keep);
      const pins = focusSafe(el, t.content, keyed);
      patchChildren(el, t.content, { keyed, keep, pins, pinned: new Set(pins.values()) });
    }
    lastHtml.set(el, html);
    fitClamps(el);
    if (openFolds.size) for (const d of el.querySelectorAll('details:not([open]):not([data-lane])')) if (openFolds.has(foldKey(d))) d.open = true;
    for (const w of waits) { const b = waitingButton(w); if (b && !b.classList.contains(w.mark)) markWaiting(b, w); }
    return true;
  }

  // docs/adr/2026-11-30-1500-a-very-long-message-clamps-with-show-more.md: html clamped to `lines` rendered lines, with a
  // Show more button under it that fitClamp shows only where the text overflows. A repaint patches each clamp back to
  // this markup, so setHTML runs fitClamps, which draws each again as the reader left it (expandedClamps).
  const clamped = (html, lines) => `<div class="clamp"><div class="clamp-text" style="-webkit-line-clamp:${lines}">${html}</div><button type="button" class="clamp-toggle" data-clamp-toggle></button></div>`;
  // The clamps the reader expanded, by their text (an expanded clamp always overflowed).
  const expandedClamps = new Set();
  const clampId = (c) => c.querySelector(':scope > .clamp-text').textContent;
  function fitClamp(c) {
    const text = c.querySelector(':scope > .clamp-text');
    const open = expandedClamps.has(clampId(c));
    c.classList.toggle('open', open);
    c.classList.toggle('overflows', open || text.scrollHeight > text.clientHeight + 1);
    c.querySelector(':scope > .clamp-toggle').textContent = open ? 'Show less' : 'Show more';
  }
  // A clamp drawn while hidden (a closed sheet) reads no height, so each is fitted again when its text changes size.
  // A repaint replaces clamp markup, and a removed text reports a size of 0, so it is let go there.
  const fitting = globalThis.ResizeObserver && new ResizeObserver((entries) => entries.forEach(({ target }) => (target.isConnected ? fitClamp(target.parentElement) : fitting.unobserve(target))));
  const watched = new WeakSet();
  function fitClamps(el) {
    for (const c of el.querySelectorAll('.clamp')) {
      fitClamp(c);
      const text = c.querySelector(':scope > .clamp-text');
      if (!watched.has(text)) { watched.add(text); fitting?.observe(text); }
    }
  }
  globalThis.document?.addEventListener('click', (ev) => {
    const b = ev.target.closest?.('[data-clamp-toggle]');
    if (!b) return;
    const id = clampId(b.parentElement);
    if (expandedClamps.has(id)) expandedClamps.delete(id); else expandedClamps.add(id);
    fitClamp(b.parentElement);
  });

  // A tap that saves something waits for the server (docs/adr/2026-11-03-1850-a-tap-waits-for-the-server-to-record-it.md,
  // docs/adr/2026-11-03-1915-every-pending-control-waits-in-one-style.md): waitOn(control, promise, {group, quiet}) disables
  // control until promise settles and marks it tap-waiting and aria-busy. page.css button[aria-busy="true"] keeps a
  // button's colours and width and shows a spinner in its text colour in place of its content. A toggle, select or
  // field keeps its face, with a spinner beside it: after its caption in a .tk-field, else just before it. group: the
  // other choices of the same setting, disabled (tap-blocked) with no spinner meanwhile. quiet: a card tap, whose thread
  // line carries the spinner, so control is only disabled (tap-blocked), as SENDING draws it.
  // A repaint meanwhile (setHTML) patches each back to its markup, so setHTML marks it again, found by its id and data
  // attributes when the repaint replaced it. Settling restores the disabled and aria-busy its latest markup had. → promise
  // Work that outlives its request (a restart, an update, a merge) draws its button with BUSY in its markup until the
  // state the page draws from says the work is done.
  const BUSY = ' disabled aria-busy="true"';
  // docs/adr/2026-11-18-2100-a-card-tap-logs-a-sending-line-and-its-button-just-disables.md: a card button whose tap is
  // sending, or whose work runs on (a Merge, a Build), is only disabled, dimmed as any disabled button (base.css), with
  // no spinner: the tap's thread line carries its sending… and its pulsing dot. waitOn's quiet does the same for a tap
  // that waits on its own request. Controls with no thread (the header, Settings, the hub) keep BUSY.
  const SENDING = ' disabled';
  const waits = new Set();
  function markWaiting(b, w) {
    w.el = b;
    w.disabled = b.disabled;
    w.busy = b.getAttribute('aria-busy');
    b.disabled = true;
    b.classList.add(w.mark);
    if (w.mark !== 'tap-waiting') return;
    b.setAttribute('aria-busy', 'true');
    if (b.tagName === 'BUTTON') return;
    w.spin?.remove();
    w.spin = document.createElement('span');
    w.spin.setAttribute('class', 'try-spin tap-beside');
    w.spin.setAttribute('aria-hidden', 'true');
    const caption = b.closest('.tk-field')?.firstElementChild;
    if (caption && caption !== b) caption.appendChild(w.spin);
    else b.before(w.spin);
  }
  const waitingButton = (w) => (w.el.isConnected && w.el.matches(w.selector) ? w.el
    : w.named ? document.body.querySelector(w.selector) : null);
  function waitFor(el, mark) {
    const named = [...el.attributes].filter(({ name }) => name === 'id' || name.startsWith('data-'));
    const w = { mark, selector: el.tagName.toLowerCase() + named.map(({ name, value }) => (value ? `[${name}="${CSS.escape(value)}"]` : `[${name}]`)).join(''), named: named.length > 0 };
    markWaiting(el, w);
    waits.add(w);
    return w;
  }
  function waitOn(control, promise, { group = [], quiet = false } = {}) {
    const mine = [waitFor(control, quiet ? 'tap-blocked' : 'tap-waiting'), ...[...group].filter((el) => el !== control).map((el) => waitFor(el, 'tap-blocked'))];
    const done = () => {
      for (const w of mine) {
        waits.delete(w);
        w.spin?.remove();
        // setHTML keeps w.el the node it last marked; one a plain innerHTML replaced is gone with its mark.
        const b = w.el;
        if (!b.classList.contains(w.mark)) continue;
        b.classList.remove(w.mark);
        if (w.mark === 'tap-waiting') { if (w.busy === null) b.removeAttribute('aria-busy'); else b.setAttribute('aria-busy', w.busy); }
        b.disabled = w.disabled;
      }
    };
    promise.then(done, done);
    return promise;
  }

  // docs/adr/2026-11-05-0200-a-tap-spins-until-the-board-shows-its-change.md
  // pending.within(work, onLate): resolves when work settles, or after PENDING_LATE_MS calls onLate() and resolves, so
  // waitOn's spinner rests either way. The board's taps wait through it in app.js spinUntil; the Questions page, the
  // permission switches and the Hub page's Restart wait through their own page loads.
  const PENDING_LATE_MS = 60000;
  const pending = {
    within(work, onLate) {
      let timer;
      const late = new Promise((resolve) => { timer = setTimeout(() => { onLate(); resolve(); }, PENDING_LATE_MS); });
      return Promise.race([work, late]).finally(() => clearTimeout(timer));
    },
  };

  // Why a board request failed, from what the hub marks on its answer (hub/hub.mjs sendDown, hub/front-door.mjs refuse)
  // (docs/adr/2026-11-06-0135-a-board-out-of-reach-keeps-its-copy-or-shows-a-landing.md). answer is the response, or null when
  // nothing answered or the request timed out; online is navigator.onLine. → {state, line, hint, retries}: the landing's
  // two lines, and whether the board can come back by itself, so the page keeps retrying.
  const BACK = 'This page comes back by itself.';
  const DOWN = {
    restarting: { line: 'Board restarting' },
    stopped: { line: 'Board stopped', hint: 'Nothing answers on its port. Its Claude session has to start it.' },
    removed: { line: 'This board is gone', hint: 'The hub no longer lists it.', retries: false },
    access: { line: 'You no longer have access', retries: false },
    erroring: { line: 'Board restarting', hint: 'It answers with errors. Retrying for 30 seconds.' },
    unreachable: { line: 'Board offline', hint: 'The hub, your connection or the host is down. Retrying.' },
  };
  const RESTART_WHY = { code: 'Its code changed.', starting: 'It’s starting.', crashed: 'It stopped, and the hub is starting it again.' };
  // The access hint names the owner's account in the tailnet adapter's words, which a refusal carries
  // (docs/adr/2026-12-05-1612-the-pages-access-hint-names-the-account-the-refusal-carries.md); an answer with none
  // reads tailnet account.
  const accessHint = (answer) => `Only its owner’s ${answer.headers.get('x-kickflip-account') || 'tailnet account'} opens it.`;
  function downOf(answer, online = navigator.onLine !== false) {
    const why = online && answer ? answer.headers.get('x-kickflip-down') : null;
    const state = !online || !answer ? 'unreachable'
      : RESTART_WHY[why] ? 'restarting'
        : DOWN[why] ? why
          : answer.headers.get('x-app-shell') ? 'access'
            : why || answer.headers.get('x-kickflip-hub') ? 'erroring' : 'unreachable';
    return { state, retries: true, ...DOWN[state], ...(state === 'restarting' ? { hint: `${RESTART_WHY[why]} ${BACK}` } : {}), ...(state === 'access' ? { hint: accessHint(answer) } : {}) };
  }
  // A view's place when it has no copy to show: the kickflip mark and down's two lines, as the no-access page has them.
  const downLanding = (down) => `<div class="down-landing" data-down="${down.state}"><img class="down-landing-mark" src="${globalThis.BoardUI.LOGO}" width="70" height="60" alt="">
<p class="down-landing-line">${esc(down.line)}</p><p class="down-landing-hint">${esc(down.hint)}</p></div>`;
  // The landing for a board that loaded but threw while drawing (docs/adr/2026-11-12-0400-a-board-that-throws-while-drawing-shows-a-landing-with-the-error.md):
  // the error's message, its stack behind Show details, Reload and Copy error (app.js wires them).
  const drawLanding = (err) => `<div class="down-landing" data-down="draw"><img class="down-landing-mark" src="${globalThis.BoardUI.LOGO}" width="70" height="60" alt="">
<p class="down-landing-line">This board couldn't draw</p><p class="down-landing-hint">The board loaded, but it threw while drawing. Your data is fine.</p>
<p class="down-landing-hint"><b>${esc(err?.name || 'Error')}:</b> ${esc(err?.message ?? String(err))}</p>
<div class="down-landing-buttons"><button type="button" data-draw="reload">Reload</button> <button type="button" data-draw="copy">Copy error</button> <button type="button" data-draw="more">Show details</button></div>
<pre class="down-landing-stack" hidden>${esc(err?.stack || '')}</pre></div>`;
  // The line over a side page painted from its copy while the board can't be reached.
  const copyNote = (what, savedAt) => `<p class="note copy-note">Copy of ${esc(what)} as of ${since(savedAt)}. Read only.</p>`;
  // docs/adr/2026-11-16-1600-owner-taps-wait-for-the-host-in-the-outbox.md
  // One try of an outbox's send (app-sends.js): send(signal) runs with an abort
  // signal and the try gives up after SEND_LIMIT_MS, so a tap reads sending… at most that long. → send's promise, or a
  // rejection marked timedOut. A send that got no answer at all carries unreachable (claude.js send).
  // docs/adr/2026-11-30-2305-a-send-is-not-sent-only-once-the-board-holds-nothing-under-its-send-id.md: a send timed
  // out or cut off may still have reached the board, so before it rejects, held(signal) asks the board whether it holds
  // the send under its sendId (heldAt), in what is left of the limit. A send still out as its last CHECK_MS begin is asked
  // about while it goes on. One the board holds resolves as sent, with null; one it doesn't, or a check that fails or has
  // no answer in time, rejects as before.
  const SEND_LIMIT_MS = 15000, CHECK_MS = 3000;
  function within(run, ms) {
    const abort = new AbortController();
    let timer;
    const late = new Promise((resolve, reject) => {
      timer = setTimeout(() => { abort.abort(); reject(Object.assign(new Error(`No answer in ${ms / 1000} s`), { timedOut: true })); }, ms);
    });
    return Promise.race([run(abort.signal), late]).finally(() => clearTimeout(timer));
  }
  function sendWithin(send, held = null) {
    const sent = within(send, SEND_LIMIT_MS);
    if (!held) return sent;
    const ends = Date.now() + SEND_LIMIT_MS;
    const check = () => within(held, ends - Date.now()).catch(() => false);
    let timer;
    const found = new Promise((resolve) => { timer = setTimeout(async () => { if (await check()) resolve(null); }, SEND_LIMIT_MS - CHECK_MS); });
    const settled = sent.catch(async (e) => {
      if (e?.unreachable && (await check())) return null;
      throw e;
    });
    return Promise.race([settled, found]).finally(() => clearTimeout(timer));
  }
  // The check a sendWithin takes: the server's sent check at url (board server.mjs /api/sent).
  // → (signal) → whether the server holds the send.
  const heldAt = (url) => async (signal) => {
    const r = await fetch(url, { cache: 'no-store', signal });
    return r.ok && (await r.json()).recorded === true;
  };
  // [A failed send retries by itself, and an X takes it back](../../docs/adr/2026-12-26-1045-a-failed-send-retries-by-itself-and-an-x-takes-it-back.md)
  // How long after the start of a send's tries-th failed try its next one starts, in ms: 1, 2, 3, 4 and then 5 s while its
  // line is on screen, else doubling from 1 s up to 60 s.
  const retryGap = (tries, onScreen) => 1000 * (onScreen ? Math.min(tries, 5) : Math.min(2 ** (tries - 1), 60));
  // Why the server refused a send, which ends its tries, or null for a failure to try again. Signed out, too slow, another
  // board's answer and too many at once are failures, and so is any answer without a reason.
  const NO_REFUSAL = [401, 403, 408, 421, 429];
  const refusedWhy = (e) => (e?.status >= 400 && e.status < 500 && !NO_REFUSAL.includes(e.status) && e.reason) || null;

  // docs/adr/2026-12-25-1100-a-stopping-board-takes-no-new-work-and-has-15-seconds-to-finish.md
  // A change that doesn't go through the outbox: run() sends it, → its Response, or ClaudeSite.send's promise. A
  // restarting board or hub turns it away before doing any of it (x-kickflip-restarting), so it goes again once the hub
  // answers, for AGAIN_LIMIT_MS at most. Any other failure is run's own and never sent twice. → run's answer
  const AGAIN_LIMIT_MS = 45000;
  async function throughRestart(run, { sleep = (ms) => new Promise((r) => setTimeout(r, ms)), hubUp = () => fetch('/_hub/status.json', { cache: 'no-store' }).then((r) => r.ok, () => false) } = {}) {
    for (let waited = 0; ;) {
      const { out, refused } = await run().then((answer) => ({ out: answer, refused: null }), (e) => { if (!e?.restarting) throw e; return { out: null, refused: e }; });
      if (!refused && !out?.headers?.has?.('x-kickflip-restarting')) return out;
      do { await sleep(1000); waited += 1000; } while (waited < AGAIN_LIMIT_MS && !(await hubUp()));
      if (waited >= AGAIN_LIMIT_MS) { if (refused) throw refused; return out; }
    }
  }

  // A change to the hub's own pages (a POST under /_hub/, or init's method), sent through throughRestart. → its Response
  const hubChange = (url, init) => throughRestart(() => fetch(url, { method: 'POST', ...init }));

  // While a board restarts, the hub answers its own 502 page, and a request can fail outright. fetchJSON waits that out:
  // on a network error, a 5xx or a body that isn't JSON it calls onWait(waitedMs, down) and retries with a growing backoff,
  // then throws once about limit ms have passed, the error carrying down (downOf). Any other answer resolves
  // {ok, status, body}, a 404's {error} included.
  // tag is the version of the board the page holds: an unchanged board answers 304, which resolves with body null
  // (docs/adr/2026-11-04-0128-the-board-download-leaves-out-resolved-questions.md).
  const RESTARTING = 'Board restarting…';
  const restartNotice = () => `<span class="muted small restarting">${RESTARTING}</span>`;
  async function fetchJSON(url, { onWait = () => {}, limit = 30000, tag = null, fetch: get = globalThis.fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
    let waited = 0;
    let delay = 500;
    for (;;) {
      let failure;
      let answer = null;
      try {
        const r = await get(url, { cache: 'no-store', ...(tag ? { headers: { 'if-none-match': `"${tag}"` } } : {}) });
        if (r.status === 304) return { ok: true, status: 304, body: null };
        const body = await r.text().then((t) => JSON.parse(t)).catch(() => undefined);
        if (body !== undefined && r.status < 500) { globalThis.BoardUI.changes?.reached(r); return { ok: r.ok, status: r.status, body }; }
        answer = r;
        failure = new Error(r.status >= 500 ? `the board answered ${r.status}` : 'the board did not answer with JSON');
      } catch { failure = new Error('Offline. Is the host awake?'); }
      failure.down = downOf(answer);
      if (waited >= limit) throw failure;
      onWait(waited, failure.down);
      await sleep(delay);
      waited += delay;
      delay = Math.min(delay * 2, 4000);
    }
  }

  // Where the part of win's page in view starts, {left, top}, in the measure of its getBoundingClientRect. Chrome
  // measures that from the layout viewport, so this is the visual viewport's offset in it; an iPhone measures it from the
  // top of what is in view, so this is 0 there however far the view slid.
  const viewCorner = (win) => ({ left: Math.round(win.visualViewport.pageLeft - win.scrollX), top: Math.round(win.visualViewport.pageTop - win.scrollY) });

  // docs/adr/2026-12-26-1057-an-iphones-home-screen-page-goes-back-once-the-keyboard-has-closed.md
  // Whether a keyboard covers win's page: it leaves out more than a hardware keyboard's bar of shortcuts does, and a pinch
  // zoom is none. innerHeight can read short while iOS slides the view.
  const pageHeight = (win) => Math.max(win.innerHeight, win.document.documentElement.clientHeight);
  const keyboardUp = (win) => !(win.visualViewport.scale >= 1.05) && pageHeight(win) - win.visualViewport.height > 100;
  // Whether a text box has focus in doc or in a frame of it. A frame this page can't read into may hold one.
  const typingIn = (doc) => {
    const at = doc.activeElement;
    if (at?.tagName === 'IFRAME') return !at.contentDocument || typingIn(at.contentDocument);
    return at?.tagName === 'TEXTAREA' || at?.tagName === 'INPUT' || Boolean(at?.isContentEditable);
  };
  // The height of win's view. An iPhone's Home Screen app goes on reading it short once the keyboard has closed, so there,
  // with no keyboard up and nothing typed in, it is the page's.
  const viewHeight = (win) => {
    const { height, scale } = win.visualViewport;
    return win.navigator?.standalone && !(scale >= 1.05) && !keyboardUp(win) && !typingIn(win.document) ? pageHeight(win) : height;
  };

  // After ui-icon-text.js, whose iconText, ICON_SHAPES and ICON_COLOURS stay on BoardUI. ui-sheet.js adds the sheet stack.
  globalThis.BoardUI = {
    ...globalThis.BoardUI,
    LINK_ARROW, escText, viewCorner, pageHeight, keyboardUp, typingIn, viewHeight,
    esc, record, time, ago, lasted, since, clock, etaLine, cardTime, replyBody, setHTML, setFold, foldKind, clamped, BUSY, SENDING, waitOn, pending, fetchJSON, RESTARTING, restartNotice, downOf, downLanding, drawLanding, copyNote, SEND_LIMIT_MS, sendWithin, heldAt, retryGap, refusedWhy, throughRestart, hubChange,
    attachments, pictureUrls, attachButton, dropZone, sendButton, SEND_ALL_KEYS, SEND_ALL_HINT, sendNth, keyedSend, pendingFiles, uploadTiles, sentFiles, protoButton, grillButton, visualButton, REQUEST_BUTTON, requestRow, requestShown, keyedRequest, requestOf, boxSkill, requestWords, mark, statusMark, MARK_ICONS, WORKING_DOT, AGENT_DOT, PAUSED, BADGE_TONES, badge,
  };
})();
