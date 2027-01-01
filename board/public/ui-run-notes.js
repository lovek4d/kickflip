// A run's notes, as its reader sheet draws them (app-reader.js openRunNotes). Needs ui.js; ui-markdown.js loads later,
// so markdown is looked up when notes draw.
(function () {
  const { esc, time } = globalThis.BoardUI;
  // docs/adr/2026-11-28-2200-every-thread-message-and-new-strip-row-draws-as-markdown.md: a single newline kept as a break.
  const markdown = (src, links) => globalThis.BoardUI.markdown(src, links, { breaks: true });
  // [An agent's notes show everything it was told](../../docs/adr/2026-12-24-0200-an-agents-notes-show-everything-it-was-told.md)
  // Who sent each thing a run is told, by its from (run-notes.mjs).
  const TOLD_BY = {
    brief: 'Brief', pause: 'The board: its pause cleared', ask: 'Its question to the orchestrator', orchestrator: 'The orchestrator', owner: 'The owner',
    notes: "The orchestrator added to the task's notes", land: "The board: it couldn't merge", check: 'The board: its quick check failed',
  };
  // An entry's heading: who sent it and when, and whether its agent has yet to read it. The brief that opens the notes is
  // headed Brief alone.
  const toldHeading = (e, first) => (first && e.from === 'brief' ? TOLD_BY.brief : `${TOLD_BY[e.from]} · ${time(e.at)}`) + (e.read ? '' : ' · not read yet');
  // A failed land's or check's message is a command's output, shown as it was written; the rest is prose. Each is drawn
  // apart from what is around it, so a fence one leaves open ends with it.
  const OUTPUT = ['land', 'check'];
  // A run's notes: md, its agent's log (null with none), with told, what it was told, each entry after as many of the
  // log's lines as it held when that was sent. part, as ui-threads.js runsOf gives it, marks one row's. source: as
  // written, not drawn.
  function runNotes(md, told, { part = null, links = null, source = false } = {}) {
    const lines = md === null ? [] : md.split('\n');
    const draw = (text) => (source ? esc(text) : globalThis.BoardUI.markdown(text, links));
    const drawEntry = (e, i) => {
      const heading = toldHeading(e, i === 0);
      if (source) return draw(`## ${heading}\n\n${e.text}\n\n`);
      return `<section class="told"><h2>${esc(heading)}</h2>${OUTPUT.includes(e.from) ? `<pre>${esc(e.text)}</pre>` : markdown(e.text, links)}</section>`;
    };
    // The log's lines from to to, with the entries first to last in their places. A log its agent has since shortened
    // holds its later entries at its end.
    const stretch = (from, to, first, last) => {
      const out = [];
      let at = from;
      const log = (end) => { if (end > at) out.push(draw(lines.slice(at, end).join('\n') + (source && end < lines.length ? '\n' : ''))); at = Math.max(at, end); };
      told.slice(first, last).forEach((e, i) => { log(Math.min(e.line, to)); out.push(drawEntry(e, first + i)); });
      log(to);
      return out.join('');
    };
    const end = lines.length;
    if (source) return `<pre class="reader-raw">${stretch(0, end, 0, told.length)}</pre>`;
    if (!part) return `<article class="plan reader-md">${stretch(0, end, 0, told.length)}</article>`;
    // A resume from before the board kept what a run is told finds its place by its lines.
    const byLine = (line) => { const i = told.findIndex((e) => e.line >= line); return i < 0 ? told.length : i; };
    const from = Math.min(part.from, end);
    const to = Math.min(part.to ?? end, end);
    const first = part.toldFrom ?? byLine(part.from);
    const last = part.toldTo ?? (part.to === null ? told.length : byLine(part.to));
    return `<article class="plan reader-md">${stretch(0, from, 0, first)}<div class="reader-resumed">${stretch(from, to, first, last)}</div>${stretch(to, end, last, told.length)}</article>`;
  }

  Object.assign(globalThis.BoardUI, { runNotes });
})();
