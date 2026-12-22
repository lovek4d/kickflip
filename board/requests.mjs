// The page's request table (public/ui-requests.js), run here as the page runs it, so the board names each request by the
// one table (the event a tap sends, the brief kind an ask carries) and shows a skill's words as the page does.
// docs/adr/2026-12-02-2200-the-page-reads-its-requests-from-one-table.md
import fs from 'node:fs';
import vm from 'node:vm';

const page = vm.createContext({});
vm.runInContext(fs.readFileSync(new URL('./public/ui-requests.js', import.meta.url), 'utf8'), page);
export const { REQUESTS, requestBy, typedText } = page.BoardUI;
