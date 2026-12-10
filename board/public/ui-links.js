// Links the refs in Claude- and owner-written text as the board renders it, so no one links a ref by hand: a card's
// ref opens that card, a Linear id or PR opens its page, and a bare URL becomes a link. Needs ui.js; load it before
// the ui-*.js files that render text.
(function () {
  const { esc, escText, record } = globalThis.BoardUI;
  // The Linear id shape, which an internal ref shares.
  const LINEAR_ID = /^([A-Z][A-Z0-9]*)-\d+$/;
  const LINEAR_ISSUE = /^https:\/\/linear\.app\/[^/]+\/issue\//;
  // A GitHub ticket's ref (board/domain.mjs refOf).
  const ISSUE = /^#\d+$/;
  const prUrl = (repo, n) => `https://github.com/${repo}/pull/${n}`;

  // What a renderer needs to link text shown on item `key` (null for none): each ref, and each card id that differs
  // from its ref, to its card's key, the issue url prefix of each Linear team the board's cards link to (none on a
  // board without a workspace), each card's ticket in long form to its card's key, the board's repo (`repo`: that
  // item's, else the one repo every card is on, null across several) for a bare #n that is no card's ref and for a
  // stored ref to show short, `key` itself, and `base`, which a page other than the board sets to './' so a card link
  // opens the board. A ref shaped like a Linear id, such as INT-<n>, or a ticket #n links from anywhere; an item file's own short
  // id, such as B1, links only from that file's cards, since another item file's plan reuses those names.
  function linkContext(items = [], key = null, { base = '' } = {}) {
    const file = key && !key.startsWith('ask:') ? key.slice(0, key.indexOf('/')) : null;
    const byRef = new Map();
    for (const i of items) {
      for (const ref of new Set([i.ref, i.id])) {
        if (!ref || (!LINEAR_ID.test(ref) && !ISSUE.test(ref) && i.file !== file)) continue;
        byRef.set(ref, [...(byRef.get(ref) || []), i]);
      }
    }
    const refs = Object.create(null);
    for (const [ref, list] of byRef) {
      const pick = list.length === 1 ? list[0] : list.find((i) => i.file === file);
      if (pick) refs[ref] = pick.key;
    }
    const lanes = Object.create(null);
    const current = Object.create(null);
    for (const i of items) {
      lanes[i.key] = i.lane;
      current[i.key] = i.ref || i.id;
    }
    const teams = Object.create(null);
    const repos = Object.create(null);
    const tickets = Object.create(null);
    for (const i of items) {
      if (i.repo) repos[i.repo.split('/')[1]] = i.repo;
      if (i.repo && ISSUE.test(i.ref || '')) tickets[i.repo + i.ref] = i.key;
      else if (i.kind !== 'ask' && LINEAR_ID.test(i.ref || '')) tickets[i.ref] = i.key;
      for (const l of i.linear || []) {
        const team = LINEAR_ID.exec(l.id || '')?.[1];
        const prefix = LINEAR_ISSUE.exec(l.url || '')?.[0];
        if (team && prefix && !teams[team]) teams[team] = prefix;
      }
    }
    const item = items.find((i) => i.key === key);
    // A bare #n that is one of the item's own PRs links to that PR's repo, which can differ from the item's.
    const prRepos = Object.fromEntries((item?.prs || []).filter((p) => p.repo).map((p) => [`#${p.number}`, p.repo]));
    const boardRepos = new Set(items.map((i) => i.repo).filter(Boolean));
    const repo = item?.repo || (boardRepos.size === 1 ? [...boardRepos][0] : null);
    return { refs, lanes, current, teams, repos, prRepos, tickets, repo, key, base };
  }

  const TOKEN = new RegExp([
    String.raw`\{ref([1-9]\d*)\}`,
    String.raw`(https?:\/\/[^\s<>"'\u0000-\u001f]+)`,
    String.raw`(?<![\w.\/-])(?:([A-Za-z0-9][\w.-]*)\/)?([A-Za-z0-9][\w.-]*)#(\d+)(?!\w)`,
    String.raw`(?<![\w&#\/])#(\d+)(?!\w)`,
    String.raw`(?<![\w-])([A-Za-z]\w*(?:-\w+)*)`,
  ].join('|'), 'g');
  const out = (href, label) => `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(label)}</a>`;
  // A link to a page on this hub opens in place; only another origin opens a new window.
  const opensHere = (href) => !/^[a-z][\w+.-]*:/i.test(href) || Boolean(globalThis.location?.origin && href.startsWith(location.origin + '/'));
  const anyLink = (href, label) => (opensHere(href) ? `<a href="${esc(href)}">${esc(label)}</a>` : out(href, label));
  const count = (s, c) => s.split(c).length - 1;

  // Trailing punctuation ends a sentence, not the URL, unless it closes a bracket the URL opened.
  function urlLink(raw) {
    let url = raw;
    while (/[.,;:!?)\]]$/.test(url)) {
      const c = url.at(-1);
      if ((c === ')' && count(url, '(') >= count(url, ')')) || (c === ']' && count(url, '[') >= count(url, ']'))) break;
      url = url.slice(0, -1);
    }
    return anyLink(url, url) + esc(raw.slice(url.length));
  }

  // The card row's lane ring (style.css .status), at the link's text size, after the id.
  const laneRing = (lane) => (lane ? `<span class="status link-lane ${esc(lane)}"></span>` : '');
  // Every task reference is this: a link to its card, ending with its lane ring, after any lead words
  // (docs/adr/2026-11-13-1120-every-task-reference-links-and-shows-its-lane-ring.md).
  // A dep outside the board (deps.mjs outsideLink: another board's task or a PR) carries its own url, and opens in a new tab.
  const taskLink = (key, ref, lane, { base = '', cls = '', lead = '', title = '', attrs = '', url = '' } = {}) => `<a${cls ? ` class="${cls}"` : ''} href="${esc(url || `${base}#selectedCard=${encodeURIComponent(key)}`)}"${url ? ' target="_blank" rel="noopener"' : ''}${title ? ` title="${esc(title)}"` : ''}${attrs}>${esc(lead)}${esc(ref)}${laneRing(lane)}</a>`;
  // The keys of the cards whose links html draws (taskLink's #selectedCard=<key>), and the lanes a context has for them in
  // that order: what a surface compares to know a ring it drew has gone stale.
  const ringKeys = (html) => [...new Set([...html.matchAll(/#selectedCard=([^"&]+)/g)].map((m) => decodeURIComponent(m[1])))];
  const ringLanes = (keys, ctx) => JSON.stringify(keys.map((k) => record(ctx.lanes || {}, k)));
  // docs/adr/2026-11-13-0230-a-card-reference-is-drawn-by-one-helper-with-its-lane-ring.md
  // A card named by key (a ref in text, a thread line naming a card): the ref the card has now (its ticket once it has
  // one, else its id), as a taskLink. A card off the board reads by ref, the one the server named it by (domain.mjs
  // keyRef, an archived card's ticket), else its id, never its <file>/<id> key. was: the ref the text named, as the
  // link's title when the card reads otherwise now.
  const cardRef = (key, ctx = {}, { className = '', was = null, ref = null } = {}) => {
    const shown = record(ctx.current || {}, key) || ref || key.slice(key.indexOf('/') + 1);
    return taskLink(key, shown, record(ctx.lanes || {}, key), { base: ctx.base || '', cls: className, title: was && was !== shown ? `was ${was}` : '' });
  };
  const cardLink = (ref, ctx) => cardRef(record(ctx.refs, ref), ctx, { was: ref });

  // The longest hyphen-prefix of a word that is a known ref or a Linear id, then the rest as text.
  function wordLink(word, ctx) {
    for (let w = word; w; w = w.includes('-') ? w.slice(0, w.lastIndexOf('-')) : '') {
      const rest = escText(word.slice(w.length));
      if (record(ctx.refs, w)) return cardLink(w, ctx) + rest;
      const team = LINEAR_ID.exec(w)?.[1];
      const prefix = team && team !== 'INT' && record(ctx.teams, team);
      if (prefix) return out(prefix + w, w) + rest;
    }
    return escText(word);
  }

  // docs/adr/2026-12-08-0741-the-page-draws-stored-refs-short-on-the-boards-repo.md
  // A line's stored ref ({type, project, id}, shared/refs.mjs), drawn from the ref, never from the words: short (#N) on
  // the board's repo, else its long form (owner/repo#N, TEAM-N). Another card's ticket opens that card, ending with its
  // lane ring, as a typed #N does; any other, the drawn card's own ticket among them, links to its PR, issue or Linear
  // page, and a Linear ticket of a team the board has no workspace for stays text
  // (docs/adr/2026-12-10-1440-a-cards-own-ticket-on-its-thread-links-to-its-page.md).
  function storedRef(ref, ctx) {
    const linear = ref.type === 'linear';
    const long = linear ? `${ref.project}-${ref.id}` : `${ref.project}#${ref.id}`;
    const shown = !linear && ref.project === ctx.repo ? `#${ref.id}` : long;
    const prefix = linear && record(ctx.teams || {}, ref.project);
    const url = !linear ? `https://github.com/${ref.project}/${ref.type === 'pr' ? 'pull' : 'issues'}/${ref.id}` : prefix ? prefix + long : null;
    const key = record(ctx.tickets || {}, long);
    if (key && key !== ctx.key) return taskLink(key, shown, record(ctx.lanes || {}, key), { base: ctx.base || '' });
    return url ? out(url, shown) : escText(shown);
  }

  // A bare #n that reads as a hex colour stays text.
  const colour = (n) => n.startsWith('0') || n.length === 6 || n.length === 8;

  // Plain text in, escaped HTML out, with each ref linked.
  function linkText(text, ctx = {}) {
    const s = String(text ?? '');
    let html = '';
    let at = 0;
    for (const m of s.matchAll(TOKEN)) {
      const [all, placed, url, owner, name, n, bare, word] = m;
      html += escText(s.slice(at, m.index));
      at = m.index + all.length;
      const stored = placed && ctx.stored?.[placed - 1];
      if (placed) html += stored ? storedRef(stored, ctx) : escText(all);
      else if (url) html += urlLink(url);
      else if (name) {
        const repo = owner ? `${owner}/${name}` : record(ctx.repos, name);
        html += repo ? out(prUrl(repo, n), all) : escText(all);
      } else if (bare) html += record(ctx.refs, all) ? cardLink(all, ctx) : record(ctx.prRepos, all) ? out(prUrl(ctx.prRepos[all], bare), all) : ctx.repo && !colour(bare) ? out(prUrl(ctx.repo, bare), all) : escText(all);
      else html += wordLink(word, ctx);
    }
    return html + escText(s.slice(at));
  }

  const TAG = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w-]*)(?:[^>"']|"[^"]*"|'[^']*')*>/g;
  // Text inside these stays as written: a link can't nest in a link or a control, and preformatted text is code.
  const KEEP = new Set(['a', 'button', 'label', 'option', 'pre', 'script', 'select', 'style', 'textarea']);
  const ENTITY = /(&(?:#x[\da-f]+|#\d+|[a-z][a-z\d]*);)/i;
  const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  function decode(e) {
    const n = e.slice(1, -1).toLowerCase();
    if (n[0] !== '#') return record(NAMED, n) ?? null;
    const code = n[1] === 'x' ? parseInt(n.slice(2), 16) : parseInt(n.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : null;
  }
  // An HTML text run, decoded, each stretch of plain text through draw (plain text in, HTML out); an entity with no
  // plain-text form is kept as written.
  function textRun(run, draw) {
    let html = '';
    let buf = '';
    for (const [n, part] of run.split(ENTITY).entries()) {
      const plain = n % 2 ? decode(part) : part;
      if (plain !== null) { buf += plain; continue; }
      html += draw(buf) + part;
      buf = '';
    }
    return html + draw(buf);
  }
  const linkRun = (run, ctx) => textRun(run, (plain) => linkText(plain, ctx));

  // An HTML fragment with each text run between its tags through draw, as textRun does; tags and attributes as written.
  function mapText(html, draw) {
    const s = String(html ?? '');
    let res = '';
    let at = 0;
    for (const m of s.matchAll(TAG)) {
      res += textRun(s.slice(at, m.index), draw) + m[0];
      at = m.index + m[0].length;
    }
    return res + textRun(s.slice(at), draw);
  }

  // An HTML fragment Claude wrote, with refs linked in its text outside links, controls and <pre>.
  function linkHtml(html, ctx = {}) {
    const s = String(html ?? '');
    let res = '';
    let at = 0;
    let keep = 0;
    for (const m of s.matchAll(TAG)) {
      const run = s.slice(at, m.index);
      res += keep ? run : linkRun(run, ctx);
      res += m[0];
      at = m.index + m[0].length;
      const name = (m[2] || '').toLowerCase();
      if (KEEP.has(name) && !m[0].endsWith('/>')) keep = Math.max(0, keep + (m[1] ? -1 : 1));
    }
    const tail = s.slice(at);
    return res + (keep ? tail : linkRun(tail, ctx));
  }

  Object.assign(globalThis.BoardUI, { linkContext, ringKeys, ringLanes, laneRing, taskLink, cardRef, linkText, linkHtml, mapText, opensHere, anyLink });
})();
