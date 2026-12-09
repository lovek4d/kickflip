// The page's request table and slash parse (public/ui-requests.js), run here as the page runs them, so the board's
// intake reads a typed word as the page does: its button's intent, whatever source the words came from.
// docs/adr/2026-12-09-0336-a-slash-word-is-its-buttons-intent-from-every-source.md
import fs from 'node:fs';
import vm from 'node:vm';

const page = vm.createContext({});
vm.runInContext(fs.readFileSync(new URL('./public/ui-requests.js', import.meta.url), 'utf8'), page);
export const { REQUESTS, requestBy, slashOf } = page.BoardUI;

// An ask's data as the board stores it: a slash word in its words is its request (its brief kind), and leaves them, as
// the page's New task sends it; a request already named wins over the word. Everything else it carries stays as it is.
export function askIntent(data) {
  const slash = slashOf(String(data.text ?? ''));
  const request = data.request ?? (slash.flag && requestBy('flag', slash.flag).brief);
  if (!request) return data;
  return { ...data, ...(slash.flag ? { text: slash.text } : {}), request };
}
