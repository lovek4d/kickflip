// [What an open task shows is synced](../../docs/adr/2026-12-31-1700-what-an-open-task-shows-is-synced.md)
// The parts of a board's copy that come from logs: each run's activity and each build's and script's output (ui-enums.js
// KEPT's asked rows). The page asks GET /api/logs for what each gained since where its copy ends (board/logs-since.mjs)
// and joins the answer on here, for the board on screen (app-snapshot.js askLogs) and every other board's saved copy
// (ui-snapshot.js syncCopy). Needs ui-enums.js and ui-try.js.
//   kept.activity: a task's key → {<run>: {at, steps, more, subagents, logs, live, gone, readAt}}, at the place its steps
//                  reach, more whether there are steps before them, and gone that its logs have expired
//   kept.outputs:  a task's key, or main → {build, scripts: {<log>: output}}, an output {text, start, line, size, times,
//                  started, last, now, live, readAt}, as readOutput gives it, and a build's, since, the build it is of
// live is whether it still grew at readAt, this device's time.
(function () {
  const { keeps, buildOf, mainBuild } = globalThis.BoardUI;
  // [The caps](../../docs/adr/2026-12-31-1700-what-an-open-task-shows-is-synced.md): a run's newest steps and an output's
  // newest bytes, whole lines, as board/run-read.mjs STEPS and board/logs-since.mjs OUTPUT_KEPT answer them. Scrolling
  // up in a sheet asks the host for the ones before.
  const STEPS_KEPT = 200;
  const OUTPUT_KEPT = 64 * 1024;
  // The most logs one request names, so its URL stays under what a server takes.
  const ASKED = 25;

  // What to ask of each log the board's tasks show: one the copy lacks, one that still grew when it was last read, and one
  // that has started again or gone on since. → lists of at most ASKED, each ask {row, key, id, held}, id the run or the
  // script's log, and held what the request says of the copy.
  function logAsks(board, kept) {
    const asks = [];
    const tasks = new Map(board.items.filter((i) => keeps('activity', i)).map((i) => [i.key, i]));
    for (const [key, runs] of kept.runs) {
      if (!tasks.has(key)) continue;
      for (const [run, { logs, live }] of Object.entries(runs)) {
        const held = kept.activity.get(key)?.[run];
        if (logs && (!held || held.live || live || held.logs !== logs)) asks.push({ row: 'runs', key, id: run, held: [key, run, held?.at ?? null] });
      }
    }
    const builds = [['main', mainBuild(board.main)], ...[...tasks].map(([key, it]) => [key, buildOf(it)])];
    for (const [key, build] of builds) {
      if (!build || ['idle', 'unread'].includes(build.phase)) continue;
      const was = kept.outputs.get(key)?.build;
      const held = was?.since === build.since ? was : null;
      const live = build.phase === 'building';
      if (!held || held.live || live) asks.push({ row: 'builds', key, since: build.since, live, held: [key, held?.line ?? null, held?.started ?? null, live] });
    }
    for (const key of tasks.keys()) {
      for (const { script } of kept.threads.get(key) || []) {
        if (!script?.log) continue;
        const held = kept.outputs.get(key)?.scripts?.[script.log];
        const live = script.state === 'running';
        if (!held || held.live || live) asks.push({ row: 'scripts', key, id: script.log, live, held: [script.log, held?.line ?? null, live] });
      }
    }
    return Array.from({ length: Math.ceil(asks.length / ASKED) }, (_, i) => asks.slice(i * ASKED, (i + 1) * ASKED));
  }
  const heldIn = (asks, row) => asks.filter((ask) => ask.row === row).map((ask) => ask.held);
  const logsUrl = (asks) => `api/logs?held=${encodeURIComponent(JSON.stringify({ runs: heldIn(asks, 'runs'), builds: heldIn(asks, 'builds'), scripts: heldIn(asks, 'scripts') }))}`;

  const newestSteps = (run) => (run.steps?.length > STEPS_KEPT ? { ...run, steps: run.steps.slice(-STEPS_KEPT), more: true } : run);
  function joinSteps(held, { at, steps = [], whole, subagents, logs, live, gone }, readAt) {
    if (gone) return { ...(held?.steps ? held : { gone: true }), logs, live, readAt };
    const joins = held?.steps && !whole;
    return { at, steps: joins ? [...held.steps, ...steps] : steps, more: joins ? held.more : steps.length >= STEPS_KEPT, subagents: subagents ?? (joins ? held.subagents : []), logs, live, readAt };
  }

  const bytesOf = (text) => {
    let n = 0;
    for (const c of text) { const code = c.codePointAt(0); n += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4; }
    return n;
  };
  // An output's newest OUTPUT_KEPT, from a whole line.
  function newestOutput(output) {
    const { text } = output;
    const over = bytesOf(text) - OUTPUT_KEPT;
    let cut = 0;
    let bytes = 0;
    let lines = 0;
    while (bytes < over) {
      const end = text.indexOf('\n', cut) + 1;
      if (!end || end === text.length) break;
      bytes += bytesOf(text.slice(cut, end));
      cut = end;
      lines++;
    }
    return cut ? { ...output, text: text.slice(cut), start: output.start + bytes, ...(output.times ? { times: output.times.slice(lines) } : {}) } : output;
  }
  // The answer starts where the copy's last line did, which may have been half written, or is the output's newest part
  // where more than that came since.
  function joinOutput(held, answer, more) {
    if (!answer) return { text: '', start: 0, line: 0, size: 0, ...more };
    if (held?.line !== answer.start || held.started !== answer.started) return { ...answer, ...more };
    const whole = held.text.slice(0, held.text.lastIndexOf('\n') + 1);
    const times = held.times && answer.times && { times: [...held.times.slice(0, whole.split('\n').length - 1), ...answer.times] };
    return { ...answer, ...times, text: whole + answer.text, start: held.start, ...more };
  }

  // An answer to asks into kept, each thing cut to its cap but those readBack(row, key, id) is true of, whose sheet is
  // scrolled up in it. → the tasks it brought something of, by row: {activity: [keys], outputs: [keys]}
  function takeLogs(kept, asks, answer, { now = Date.now(), readBack = (_row, _key, _id) => false } = {}) {
    const brought = { activity: new Set(), outputs: new Set() };
    const at = { runs: 0, builds: 0, scripts: 0 };
    for (const { row, key, id, since, live } of asks) {
      const got = answer[row][at[row]++];
      if (row === 'runs') {
        if (!got) continue;
        const runs = kept.activity.get(key) || {};
        const run = joinSteps(runs[id], got, now);
        kept.activity.set(key, { ...runs, [id]: readBack('activity', key, id) ? run : newestSteps(run) });
        if (got.gone || got.steps.length || got.whole || runs[id]?.live !== got.live) brought.activity.add(key);
        continue;
      }
      const outputs = kept.outputs.get(key) || {};
      const was = row === 'builds' ? outputs.build : outputs.scripts?.[id];
      const joined = joinOutput(row === 'builds' && was?.since !== since ? null : was, got, { live, readAt: now, ...(row === 'builds' ? { since } : {}) });
      const output = readBack('outputs', key, id) ? joined : newestOutput(joined);
      kept.outputs.set(key, row === 'builds' ? { ...outputs, build: output } : { ...outputs, scripts: { ...outputs.scripts, [id]: output } });
      if (was?.size !== output.size || was.since !== output.since || was.live !== live) brought.outputs.add(key);
    }
    return { activity: [...brought.activity], outputs: [...brought.outputs] };
  }

  // What came before the oldest step or line held, as GET /api/run and the outputs' own reads answer it, joined above it;
  // null where the copy has moved on since `from`, the step or byte asked before.
  const stepsAbove = (held, from, { activity, more }) => (held?.steps?.[0]?.id === from ? { ...held, steps: [...activity, ...held.steps], more } : null);
  const outputAbove = (held, from, { text, start, times }) => (held?.start === from ? { ...held, text: text + held.text, start, ...(held.times && times ? { times: [...times, ...held.times] } : {}) } : null);

  // The open task whose script writes the log file, whose output the copy keeps, else undefined.
  const logOwner = (file, board, threads) => board?.items.find((i) => keeps('outputs', i) && threads.get(i.key)?.some((m) => m.script?.log === file))?.key;
  // A run as the copy has it, for its sheet (app-reader.js runView): its notes, what it was told and, once a read of its
  // logs has come, its activity, owed until then. null where the device keeps none of it: its task is Done, or its part of
  // the sync hasn't come.
  function keptRun(kept, key, run) {
    const said = kept.runs.get(key)?.[run];
    if (!said) return null;
    const held = kept.activity.get(key)?.[run];
    return { markdown: said.notes, told: said.told, owed: said.logs > 0 && !held,
      ...(held ? { activity: held.steps ?? null, more: Boolean(held.more), gone: Boolean(held.gone), subagents: held.subagents ?? [], asOf: held.live && held.readAt } : {}) };
  }
  // The lines over what a sheet draws from the copy while the host is out of reach: when a thing that still grew was read
  // (readAt, else false), and that what came before the copy's first line, named by earlier, else false, is on the host.
  const pastNote = (readAt, earlier) => {
    const { asOf, onceOnline } = globalThis.BoardUI;
    return [readAt && asOf(new Date(readAt)), earlier && onceOnline(`${earlier}, kept on the host,`)].filter(Boolean).map((words) => `<p class="muted">${words}</p>`).join('');
  };

  // A task's thing of an asked row as its copy is saved, each cut to its cap.
  const mapped = (things, fn) => Object.fromEntries(Object.entries(things).map(([id, thing]) => [id, fn(thing)]));
  const CUT = {
    activity: (runs) => mapped(runs, newestSteps),
    outputs: ({ build, scripts }) => ({ ...(build ? { build: newestOutput(build) } : {}), ...(scripts ? { scripts: mapped(scripts, newestOutput) } : {}) }),
  };
  const newestOf = (name, thing) => CUT[name](thing);

  // [The device saves only what changed](../../docs/adr/2026-12-31-1640-the-device-saves-only-what-changed.md)
  // The logs of a task's thing of an asked row, each saved as a record of its own (ui-snapshot.js saveBoard) by the id it
  // has there: a run's activity by its run, a script's output by its log's name, which ends .log, and a build's as build.
  // withLog gives the thing, undefined before its first, with one of them put back.
  const logsIn = (name, thing) => Object.entries(name === 'activity' ? thing : { ...thing.scripts, ...(thing.build ? { build: thing.build } : {}) });
  const withLog = (name, thing, id, log) => (name === 'activity' || id === 'build' ? { ...thing, [id]: log } : { ...thing, scripts: { ...thing?.scripts, [id]: log } });
  // Whether two copies of one log hold the same of it, whenever each was read. A log only grows, so where the copy starts
  // and ends says so. The one saved is then left, whose own place and time still fit what it holds.
  const heldAs = ({ steps, more, logs, live, gone, start, size, started, since }) => JSON.stringify([steps && [steps.length, steps[0]?.id, steps.at(-1)?.id], more, logs, live, gone, start, size, started, since]);
  const sameLog = (a, b) => a === b || heldAs(a) === heldAs(b);

  Object.assign(globalThis.BoardUI, { logsIn, withLog, sameLog, logAsks, logsUrl, takeLogs, stepsAbove, outputAbove, logOwner, keptRun, pastNote, newestOf });
})();
