// [What you change goes straight into the device's copy](../../docs/adr/2026-12-31-2130-what-you-change-goes-straight-into-the-devices-copy.md)
// A draft as this device keeps it, one record for what was typed or picked here and what its server says, the newer of
// each field: {sendId, root, draft, unsent, ts, and what app-sends.js adds}. draft is the server's own shape
// (shared/drafts.mjs), {id, text, files, choice?, fields?, at?, times}, a form's emptied field null; unsent names the
// fields changed here that the server hasn't answered for; ts is when the oldest of those was made. Each function gives
// a new record, the same one where nothing changes, or undefined for none.
//   changed(record, {sendId, root, ts}, draft)   draft's fields its times name, changed here
//   taken(record, {sendId, root, id}, draft)     a server's draft
//   answered(record, times, draft)               the server's answer to a save of the fields in times
//   refused(record, times)                       the server won't take them, so this device alone has them
//   joined(record, other)                        another record of the same draft, such as an older page's
//   unsentOf(record)                             → the draft a save sends, its times naming the unsent fields alone
// Load it before device-store.js.
(function () {
  const FIELDS = ['text', 'files', 'choice'];
  const isForm = (id) => id.startsWith('form:');
  const valueOf = (draft, name) => (isForm(draft.id) ? draft.fields?.[name] ?? null : draft[name]);
  function put(draft, name, value, time) {
    const times = { ...draft.times, [name]: time };
    if (isForm(draft.id)) return { ...draft, fields: { ...draft.fields, [name]: value }, times };
    const { [name]: _, ...rest } = draft;
    return { ...rest, ...(value === undefined ? {} : { [name]: value }), times };
  }
  // A draft from before its fields had times changed whole at its at.
  const timesOf = (draft) => draft.times ?? Object.fromEntries(FIELDS.filter((name) => name in draft).map((name) => [name, draft.at]));
  const blank = ({ sendId, root }, id) => ({ sendId, root, draft: { id, text: '', files: [], ...(isForm(id) ? { fields: {} } : {}), times: {} }, unsent: [], ts: '' });
  // Once nothing here waits on the server, its retries are over.
  function marked(record, unsent) {
    if (unsent.length) return { ...record, unsent };
    const { tries, retryAt, ...rest } = record;
    return { ...rest, unsent };
  }

  function changed(record, of, draft) {
    let next = record ?? blank(of, draft.id);
    if (!next.unsent.length) next = { ...next, ts: of.ts };
    for (const [name, time] of Object.entries(draft.times)) {
      if (next.draft.times[name] > time) continue;
      next = { ...next, draft: put(next.draft, name, valueOf(draft, name), time), unsent: [...new Set([...next.unsent, name])] };
    }
    return next;
  }
  // The fields of draft, a server's, that are as new as the record's, or that take(name) says to take.
  function withServers(record, draft, take = (_name) => false) {
    let next = record;
    const mine = new Set(record.unsent);
    for (const [name, time] of Object.entries(timesOf(draft))) {
      if (!take(name) && next.draft.times[name] > time) continue;
      next = { ...next, draft: put(next.draft, name, valueOf({ ...draft, id: next.draft.id }, name), time) };
      mine.delete(name);
    }
    const at = [next.draft.at, draft.at].filter(Boolean).sort().at(-1);
    return marked({ ...next, draft: { ...next.draft, ...(at ? { at } : {}) } }, [...mine]);
  }
  function taken(record, of, draft) {
    if (record?.draft.at >= draft.at) return record;
    return withServers(record ?? blank(of, of.id), draft);
  }
  // A field is the server's once it answers for the change it was sent, whatever its time: a device's clock that is
  // ahead would otherwise hold it for good.
  function answered(record, times, draft) {
    return record && refused(withServers(record, draft, (name) => name in times && record.draft.times[name] === times[name]), times);
  }
  const refused = (record, times) => record && marked(record, record.unsent.filter((name) => record.draft.times[name] !== times[name]));
  function joined(record, other) {
    let next = record;
    const mine = new Set(record.unsent);
    for (const [name, time] of Object.entries(other.draft.times)) {
      if (next.draft.times[name] >= time) continue;
      next = { ...next, draft: put(next.draft, name, valueOf(other.draft, name), time) };
      if (other.unsent.includes(name)) mine.add(name); else mine.delete(name);
    }
    return next === record ? record : marked({ ...next, ts: record.unsent.length ? record.ts : other.ts }, [...mine]);
  }
  function unsentOf({ draft, unsent }) {
    const only = (from) => Object.fromEntries(unsent.map((name) => [name, from[name]]));
    const { at, fields, ...rest } = draft;
    return { ...rest, ...(fields ? { fields: only(fields) } : {}), times: only(draft.times) };
  }
  globalThis.BoardUI.draftRecord = { changed, taken, answered, refused, joined, unsentOf };
})();
