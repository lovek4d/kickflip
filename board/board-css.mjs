// The board's own CSS for tests, read through a page, so a rule can move between files without a test edit.
// docs/adr/2026-12-19-0545-the-boards-stylesheet-is-six-files-linked-in-one-order.md
import fs from 'node:fs';

const read = (file) => fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8');

// The stylesheets a page's HTML links, by file name, in link order.
export const linkedSheets = (html) => [...html.matchAll(/<link rel="stylesheet" href="(?:[^"]*\/)?([\w-]+\.css)[^"]*">/g)].map((m) => m[1]);

// The board's own sheets: log.html links the shared colours and these, and nothing else.
export const boardSheets = linkedSheets(read('log.html')).filter((f) => f !== 'colors.css');

// Their text, as one stylesheet.
export const boardCss = boardSheets.map(read).join('');

// Its rules from 900px up, every such media block together, and the rest of it.
const DESKTOP = /@media \(min-width: 900px\) \{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}/g;
export const desktopCss = boardCss.match(DESKTOP).join('\n');
export const outsideDesktopCss = boardCss.replace(DESKTOP, '');
