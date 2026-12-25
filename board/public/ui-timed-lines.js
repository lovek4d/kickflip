// Lines that arrive at moments in time, each with its time in a column at the left: an agent's activity and a build's
// output. Needs ui.js; load it before ui-try.js and ui-threads.js.
// [Activity and build output share timed lines](../../docs/adr/2026-12-25-0400-activity-and-build-output-share-timed-lines.md)
(function () {
  const { clock } = globalThis.BoardUI;
  // A time into a build: 0:03, 6:10, 1:02:03.
  function buildClock(ms) {
    const s = Math.floor(ms / 1000);
    const two = (n) => String(n % 60).padStart(2, '0');
    return s < 3600 ? `${Math.floor(s / 60)}:${two(s)}` : `${Math.floor(s / 3600)}:${two(Math.floor(s / 60))}:${two(s)}`;
  }
  // lines: [{at, html, cls}], at in ms or null, html the row's content, cls its classes. mode 'clockTime' shows the time
  // of day, 'wallTime' the time since start. → one list of rows. The column is --at characters wide, the same for every
  // row: clock time keeps room for "12:00 pm" whatever the hour, and a list with no times has no column. A time is drawn
  // from an attribute (sheets.css), so it is no part of a copy.
  function timedLines(lines, { mode, start = 0 }) {
    const words = mode === 'clockTime' ? (at) => clock(new Date(at)) : (at) => buildClock(Math.max(0, at - start));
    const latest = lines.reduce((max, l) => (l.at == null ? max : Math.max(max ?? l.at, l.at)), null);
    const width = latest === null ? 0 : mode === 'clockTime' ? clock(new Date(2000, 0, 1, 12)).length : Math.max(5, words(latest).length);
    const row = ({ at, html, cls }) => `<div class="tl-row${cls ? ` ${cls}` : ''}">${at == null ? '' : `<span class="tl-at" data-at="${words(at)}"></span>`}${html || '<br>'}</div>`;
    return `<div class="tlines${width ? ' timed' : ''}" style="--at:${width}">${lines.map(row).join('')}</div>`;
  }
  Object.assign(globalThis.BoardUI, { buildClock, timedLines });
})();
