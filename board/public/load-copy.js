// BoardUI.loadCopy: the host's load as this device last heard it, for Host load (sidebar.js openLoad) to open from at once,
// with the host out of reach too ([Host load comes with each minute's reading](../../docs/adr/2026-12-30-2240-host-load-comes-with-each-minutes-reading.md)).
// It is /_hub/load.json's answer (hub/machine-load.mjs hostLoad) with the last 24 hours of samples, saved beside the hub
// page's own answers (BoardUI.pageCopy). A process is never part of it. Load it after ui-snapshot.js.
//   now()       → the reading, or null before the first
//   read()      → a promise of the saved copy having been taken up, which may never settle (ui-snapshot.js copyStore)
//   sync()      asks for the samples since the newest one here, all of them with none, once at a time
//   beat(data)  takes the stream's `load` (hub/stream.mjs), or syncs when samples between it and the newest here are missing
//   take(data)  takes an answer holding every sample since the newest one here, dropping those past 24 hours; its
//               reading only when stamped no lower than the one here
(function () {
  const URL_AT = '/_hub/load.json';
  const KEPT_MS = 24 * 3600_000;
  /** @type {any} */
  let load = null;
  let reading = null;
  let syncing = null;
  const { shape } = document.documentElement.dataset;
  const now = () => load;
  const newest = () => load?.samples.at(-1)?.at ?? '';

  function read() {
    return reading ||= globalThis.BoardUI.pageCopy.read(URL_AT).then((copy) => {
      if (copy?.body?.shape === shape) load ||= copy.body.data;
    });
  }
  /** @param {any} answer */
  function take({ stamp, at, load: value, cores, busy, memory, samples }) {
    // An answer the hub stamped lower than the one here was read before it, and still brings its samples.
    const top = load?.stamp > stamp ? load : { stamp, at, load: value, cores, busy, memory };
    // A sample dated after the newest reading was taken before the host's clock was set back, so it goes.
    const held = (load?.samples ?? []).filter((s) => s.at <= top.at);
    const have = held.at(-1)?.at ?? '';
    const all = [...held, ...samples.filter((s) => s.at > have && s.at <= top.at)];
    const from = Date.parse(all.at(-1)?.at) - KEPT_MS;
    load = { ...top, samples: all.filter((s) => Date.parse(s.at) > from) };
    globalThis.BoardUI.pageCopy.saveAnswer(URL_AT, shape, load);
  }
  async function ask() {
    await read();
    const since = newest();
    try {
      const r = await fetch(`${URL_AT}${since && `?since=${encodeURIComponent(since)}`}`, { cache: 'no-store' });
      if (r.ok) take(await r.json());
    } catch { /* out of reach: the next beat finds the gap and asks again */ }
  }
  const sync = () => (syncing ||= ask().finally(() => { syncing = null; }));
  /** @param {any} heard */
  async function beat({ after, ...data }) {
    await read();
    if (load && (newest() === (after ?? '') || newest() >= data.samples[0].at)) take(data);
    else await sync();
  }
  globalThis.BoardUI.loadCopy = { now, read, sync, beat, take };
})();
