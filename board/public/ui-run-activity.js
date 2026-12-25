// A run's Activity, as its reader sheet draws it (app-reader.js paintRun). Needs ui.js, ui-links.js and
// ui-timed-lines.js.
(function () {
  const { esc, linkText, refText } = globalThis.BoardUI;
  // docs/adr/2026-12-09-2046-a-runs-subagents-read-from-its-log.md
  // From GET /api/run's steps and subagents (run-read.mjs readRun): {chips, steps, count}. A run that started subagents is
  // one timeline, each step tagged with its
  // lane, Main or the subagent's S<n> in start order coloured by its state, under chips, All, Main and each subagent by
  // its description, that narrow it to lane (all, main or a subagent's); a run with none reads untagged, with no chips.
  // Each step is its text, or the tool it called and that call's main argument; a subagent's start, by its description,
  // or its end, with its tokens, tool uses, time and hand-back. Each row has its step's time of day (ui-timed-lines.js);
  // a Codex run's steps have none.
  // A lane tag's colour by its subagent's state; Main, stopped and retried are grey.
  const LANE_TONES = { running: 'notice', done: 'ready', failed: 'danger' };
  function runActivity(steps, subagents, { lane = 'all', links = {} } = {}) {
    const lanes = new Map(subagents.map((s, i) => [s.lane, { n: `S${i + 1}`, state: s.state }]));
    const tag = (s) => {
      if (!lanes.size) return '';
      const sub = s.lane ? lanes.get(s.lane) : null;
      return sub ? `<span class="chip act-lane tone-${LANE_TONES[sub.state] || 'quiet'}">${sub.n}</span>` : '<span class="chip act-lane tone-quiet">Main</span>';
    };
    const tokens = (n) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
    const took = (ms) => `${Math.floor(ms / 60000)}m${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}s`;
    // A step's rows of timedLines, each at the step's time.
    const step = (s) => {
      const at = s.at ? Date.parse(s.at) : null;
      const row = (kind, html) => ({ at, html, cls: `act-step act-${kind}` });
      if (s.start !== undefined) return [row('sub', `${tag(s)}started <b>${linkText(s.start, links)}</b>`)];
      if (s.end !== undefined) return [row('sub', `${tag(s)}${s.end} · ${tokens(s.tokens)} tokens · ${s.tools} tool uses · ${took(s.ms)}`), ...(s.text ? [row('text', linkText(s.text, links))] : [])];
      if (s.tool === undefined) return [row('text', `${tag(s)}${linkText(s.text, links)}`)];
      return [row('tool', `${tag(s)}<b>${esc(s.tool)}</b>${s.arg ? ` <code>${esc(s.arg)}</code>` : ''}`)];
    };
    const shown = steps.filter((s) => lane === 'all' || (s.lane ?? 'main') === lane);
    const chip = (key, label) => `<button type="button" class="chip" data-reader="lane" data-lane="${esc(key)}" aria-pressed="${lane === key}">${label}</button>`;
    const chips = lanes.size ? `<div class="act-lanes">${chip('all', 'All')}${chip('main', 'Main')}${subagents.map((s) => chip(s.lane, `${lanes.get(s.lane).n} ${refText(s.description, links)}`)).join('')}</div>` : '';
    return { chips, steps: globalThis.BoardUI.timedLines(shown.flatMap(step), { mode: 'clockTime' }), count: shown.length };
  }
  Object.assign(globalThis.BoardUI, { runActivity });
})();
