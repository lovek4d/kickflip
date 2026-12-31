// @ts-nocheck
// [A prototype's kit draws none of kickflip's screens](../../docs/adr/2026-12-31-1030-a-prototypes-kit-draws-none-of-kickflips-screens.md)
// Frozen: the helpers and styles the kit had when it drew kickflip's own screens, for the prototypes recorded then, which
// still call them. The stage of a record with no scripts field loads this ahead of prototype-kit.js, which adds them to
// what an option gets (board/prototype-page.mjs, ui-prototype.js).
(function () {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const at = (ms) => new Date(Date.now() + ms).toISOString();
  const svg = (paths) => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
  const siteIcon = (color, paths) => `<span class="icon" style="--c:${color}" aria-hidden="true">${svg(paths)}</span>`;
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

  const style = document.createElement('style');
  style.textContent = `
  main.proto-main:has(> #stage > .kit-hub) { padding-top: 0; }
  #stage:has(> .kit-hub) { padding: 0; }
  .demo main.proto-main:has(> #stage > .kit-hub) { padding-top: env(safe-area-inset-top); }
  #stage .kit-sidebar.sidebar { position: relative; inset: auto; z-index: auto; transform: none; visibility: visible; transition: none;
    width: min(320px, 100%); height: 640px; margin: 0 auto; padding: 0 8px; border: 1px solid var(--line); border-radius: var(--radius-xl); }
  #stage .kit-sidebar.sidebar:not(.kit-head) > header.top { display: none; }
  @media (min-width: 900px) { #stage .kit-sidebar.sidebar { width: 272px; } }
  #stage .kit-sheet-strip { padding: 32px 0 0; border-radius: var(--radius-l); background: rgba(0,0,0,.35); overflow: hidden; }
  #stage .kit-sheet { max-width: 560px; margin: 0 auto; border: 1px solid var(--line); border-bottom: 0; border-radius: var(--radius-xl) var(--radius-xl) 0 0; background: var(--panel); color: var(--text); box-shadow: 0 -8px 30px rgba(0,0,0,.18); }
  #stage .kit-sheet .sheet-head { padding: 10px 16px 0; }
  #stage .kit-sheet-body { padding: 6px 16px 16px; }`;
  document.head.append(style);

  globalThis.OldPrototypeKit = { sidebar, hub, cards, sheet, fake };
})();
