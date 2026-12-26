// The named text sizes, base.css's first rule, for the hub's pages that stand alone and link no base.css: the page a site
// that is down answers with (hub/hub.mjs) and the sign-in page (hub/front-door.mjs).
// [Each place has one text size, from one short list](../docs/adr/2026-12-26-0847-each-place-has-one-text-size-from-one-list.md)
import fs from 'node:fs';

const BASE = new URL('../board/public/base.css', import.meta.url);

// → the rule's text
export const textSizes = () => /:root \{[^}]*--size-[^}]*\}/.exec(fs.readFileSync(BASE, 'utf8'))[0];
