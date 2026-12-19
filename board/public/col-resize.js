// Drag-resizing of the desktop columns (docs/adr/2026-11-10-1600-the-desktop-columns-drag-and-this-device-keeps-their-widths.md).
// A `.col-handle[data-col="sidebar"|"pane"]` drags its column's edge: the sidebar rail's, or the seam between the lanes
// and the pane. Widths are clamped (sidebar 220–420px, the lanes and the pane each 360px or more), kept
// per device for every board, and set on <html> as --sb-w and --pane-w, which page.css, sheets.css and sidebar.css read. A double-click
// on a handle forgets the width; ←/→ on a focused handle moves it 16px.
// Dragged past its minimum a column shrinks to a greyed sliver at the pointer (data-sliver on <html>), and letting go
// there collapses it: the sidebar through sidebar.js (the document's sidebar-collapse event), the pane as pane-collapsed on <html>
// (the document's pane-collapse event, either way), kept per device; the header's toggle (app-pane.js) brings the pane back at
// the centre split (docs/adr/2026-12-02-0615-a-drag-past-a-columns-minimum-collapses-it.md). Loaded after the body's first elements so the
// stored widths land before the first paint of the board.
(function () {
  const KEYS = { sidebar: 'hub:sidebarWidth', pane: 'hub:paneWidth' };
  const COLLAPSED_KEY = 'hub:paneCollapsed';
  const VARS = { sidebar: '--sb-w', pane: '--pane-w' };
  const SIDEBAR_MIN = 220, SIDEBAR_MAX = 420, LANE_MIN = 360, STEP = 16, DEFAULT_SIDEBAR = 272;
  const html = document.documentElement;
  const wide = () => window.matchMedia('(min-width: 900px)').matches;
  const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const write = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode or full: kept for this page only */ } };
  const forget = (k) => { try { localStorage.removeItem(k); } catch { /* nothing kept */ } };
  const stored = (col) => { const n = Number(read(KEYS[col])); return Number.isFinite(n) && n > 0 ? n : null; };
  // The sidebar's width now, which the pane's room depends on.
  const sidebarNow = (viewport) => (html.classList.contains('sb-collapsed') ? 0 : clamp('sidebar', stored('sidebar') ?? DEFAULT_SIDEBAR, viewport, 0));

  // → px clamped for the column: the pane's ceiling leaves the lanes their minimum beside the sidebar, and its floor
  // wins where the window is too narrow for both.
  function clamp(col, px, viewport, sidebarW) {
    if (col === 'sidebar') return Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, px));
    return Math.max(LANE_MIN, Math.min(px, viewport - sidebarW - LANE_MIN));
  }
  function paint(col) {
    if (col === 'pane' && html.classList.contains('pane-collapsed')) { html.style.setProperty(VARS.pane, '0px'); return; }
    const px = stored(col);
    if (px === null) { html.style.removeProperty(VARS[col]); return; }
    html.style.setProperty(VARS[col], `${col === 'pane' ? clamp('pane', px, window.innerWidth, sidebarNow(window.innerWidth)) : clamp('sidebar', px)}px`);
  }
  function paintAll() { paint('sidebar'); paint('pane'); }
  function set(col, px) { write(KEYS[col], String(Math.round(px))); paintAll(); }
  function reset(col) { forget(KEYS[col]); paintAll(); }
  function setPane(collapsed) {
    write(COLLAPSED_KEY, collapsed ? '1' : '0');
    html.classList.toggle('pane-collapsed', collapsed);
    paintAll();
    document.dispatchEvent(new Event('pane-collapse'));
  }
  function togglePane() {
    const collapsed = html.classList.contains('pane-collapsed');
    if (collapsed) forget(KEYS.pane);
    setPane(!collapsed);
  }
  html.classList.toggle('pane-collapsed', read(COLLAPSED_KEY) === '1');
  paintAll();
  window.addEventListener('resize', paintAll);

  // The width a handle's drag edge is at now, and the width the pointer at x asks for.
  const current = (col, el) => {
    const edge = el.getBoundingClientRect();
    return col === 'sidebar' ? edge.left + edge.width / 2 : window.innerWidth - (edge.left + edge.width / 2);
  };
  const wanted = (col, x) => (col === 'sidebar' ? x : window.innerWidth - x);

  document.addEventListener('pointerdown', (e) => {
    const el = e.target.closest?.('.col-handle');
    if (!el || !wide() || e.button > 0) return;
    const col = el.dataset.col;
    e.preventDefault();
    el.setPointerCapture?.(e.pointerId);
    el.classList.add('dragging');
    html.classList.add('col-dragging');
    const before = read(KEYS[col]);
    const min = col === 'sidebar' ? SIDEBAR_MIN : LANE_MIN;
    const move = (m) => {
      const px = wanted(col, m.clientX);
      if (px >= min) { delete html.dataset.sliver; set(col, px); return; }
      html.dataset.sliver = col;
      html.style.setProperty(VARS[col], `${Math.max(0, Math.round(px))}px`);
    };
    const end = (up) => {
      const collapse = up.type === 'pointerup' && html.dataset.sliver === col;
      delete html.dataset.sliver;
      if (collapse && before === null) forget(KEYS[col]); else if (collapse) write(KEYS[col], before);
      if (collapse && col === 'pane') setPane(true); else paintAll();
      if (collapse && col === 'sidebar') document.dispatchEvent(new Event('sidebar-collapse'));
      el.classList.remove('dragging'); html.classList.remove('col-dragging'); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', end);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  });
  document.addEventListener('dblclick', (e) => {
    const el = e.target.closest?.('.col-handle');
    if (el && wide()) reset(el.dataset.col);
  });
  document.addEventListener('keydown', (e) => {
    const el = e.target.closest?.('.col-handle');
    if (!el || !wide() || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    const col = el.dataset.col;
    e.preventDefault();
    // → grows the sidebar and shrinks the pane, as the edge moves right.
    const dx = (e.key === 'ArrowRight' ? STEP : -STEP) * (col === 'sidebar' ? 1 : -1);
    set(col, (stored(col) ?? current(col, el)) + dx);
  });

  window.ColResize = { clamp, set, reset, fit: paintAll, togglePane };
})();
