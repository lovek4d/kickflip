// A recorded prototype's pages: board/public/prototype.html, the viewer, and board/public/prototype-stage.html, the stage
// its options draw in, each with the prototype's record, the app's stylesheets and its scripts filled in, the stage's
// only where its record has them (plainStage, stageScripts). The board server
// serves both, and render-check.mjs loads the stage in headless Chrome before a prototype question publishes.
// docs/adr/2026-12-23-0201-the-prototype-pages-take-the-apps-file-list.md
// docs/adr/2026-11-18-0523-previews-run-in-a-sandboxed-opaque-origin.md: the stage, and every file of the site's own
// public folder (visuals, hand-written pages), carry SANDBOX, so the code an agent wrote runs in an opaque origin.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listedFiles } from '../hub/bundle.mjs';
import { optionFile, readPrototypes } from './prototypes.mjs';

const pub = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const PROTOTYPE_TEMPLATE = path.join(pub, 'prototype.html');
const STAGE_TEMPLATE = path.join(pub, 'prototype-stage.html');
// The header a preview's response carries: scripts run, in an origin of their own that reads nothing of the board's,
// framed or opened alone.
export const SANDBOX = { 'content-security-policy': 'sandbox allow-scripts' };
// A preview's module script (an option's file) is fetched with CORS from that opaque origin, whose Origin is null.
export const SANDBOX_MODULE = { 'access-control-allow-origin': 'null' };
// The stage of topic: /prototype-<topic>.stage.html, next to its viewer /prototype-<topic>.html.
export const stagePath = (topic) => `prototype-${topic}.stage.html`;
// [A prototype opens full screen from its pill](../docs/adr/2026-12-26-0215-a-prototype-opens-full-screen-from-its-pill.md)
// Its demo, the option in ?variant= as the whole screen. Not .html, which the app shell would answer (hub/shell.mjs).
export const demoPath = (topic) => `prototype-${topic}.demo`;
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// A page names each local script and stylesheet by its version, so a pinned file caches for good and an edit
// reaches the browser through the page, which revalidates on every visit (docs/adr/2026-10-29-1639-the-board-opens-on-the-last-visit.md).
export const versionOf = (st) => `${Math.floor(st.mtimeMs).toString(36)}-${st.size.toString(36)}`;
// Inside <script type="application/json">, so "<" is escaped and the record can't close the element.
const scriptJSON = (v) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

// The stylesheets and scripts app.html lists, linked by name beside the page, which the board serves them at.
export function appLinks() {
  const { styles, scripts } = listedFiles();
  return {
    appStyles: styles.map((f) => `<link rel="stylesheet" href="${f}">`).join('\n'),
    appScripts: scripts.map((f) => `<script src="${f}"></script>`).join('\n'),
  };
}

async function pageData(site, proto) {
  const options = await Promise.all(proto.options.map(async (o) => {
    const src = `prototypes/${optionFile(proto, o.key)}`;
    const st = await fs.stat(path.join(site, 'public', src)).catch(() => null);
    return { key: o.key, label: o.label, src: st?.isFile() ? `${src}?v=${versionOf(st)}` : null, file: src };
  }));
  return { topic: proto.topic, title: proto.title, options, design: proto.design };
}

export async function prototypePage(site, proto) {
  const title = `${proto.title} · prototype`;
  const header = { lead: 'back', backHref: proto.card ? `./#selectedCard=${encodeURIComponent(proto.card)}` : './', title, controls: false };
  const fill = { ...appLinks(), prototypeTitle: esc(title), prototypeHeader: `<!--header ${scriptJSON(header).replace(/>/g, '\\u003e')}-->`, prototypeData: scriptJSON(await pageData(site, proto)) };
  return (await fs.readFile(PROTOTYPE_TEMPLATE, 'utf8')).replace(/\{\{(appStyles|appScripts|prototypeTitle|prototypeHeader|prototypeData)\}\}/g, (_, k) => fill[k]);
}

// [A new prototype starts as a plain page](../docs/adr/2026-12-31-1840-a-new-prototype-starts-as-a-plain-page.md)
// Whether the stage of a record has nothing of the board's look: one recorded with no --board-scripts, save those from
// before there were plain ones, which the prototype-styles migration gave styles: 'board' (migrations.mjs).
export const plainStage = ({ scripts, styles }) => scripts === 'none' && !styles;
// The stage's template without what only the board's look needs. public/ui-prototype.js does the same for a kept one.
const withoutLook = (template) => template.replace(/<!--board look-->[\s\S]*?<!--\/board look-->\n/g, '');

// [A prototype's kit draws none of kickflip's screens](../docs/adr/2026-12-31-1030-a-prototypes-kit-draws-none-of-kickflips-screens.md)
// The board's scripts a stage loads, by its record's scripts: 'none', 'board' (prototype add --board-scripts), or no field on
// one recorded before there was one, which has the kit's old helpers too. public/ui-prototype.js does the same for a kept one.
function stageScripts({ scripts }) {
  if (scripts === 'none') return '';
  const { appScripts } = appLinks();
  return scripts ? appScripts : `${appScripts}\n<script src="prototype-kit-old.js"></script>`;
}

// stageKind: 'framed', the stage in its viewer, or 'demo', one option as the whole screen.
export async function prototypeStage(site, proto, stageKind = 'framed') {
  const title = stageKind === 'demo' ? proto.title : `${proto.title} · stage`;
  const look = plainStage(proto) ? { appStyles: '', toastClass: '' } : { appStyles: appLinks().appStyles, toastClass: ' class="toast"' };
  const fill = { ...look, appScripts: stageScripts(proto), stageKind, prototypeTitle: esc(title), prototypeData: scriptJSON(await pageData(site, proto)) };
  const template = await fs.readFile(STAGE_TEMPLATE, 'utf8');
  return (plainStage(proto) ? withoutLook(template) : template).replace(/\{\{(appStyles|toastClass|appScripts|stageKind|prototypeTitle|prototypeData)\}\}/g, (_, k) => fill[k]);
}

// The page a board serves at path p for a recorded prototype, its viewer, its stage or its demo: {template, preview, html()},
// preview whether an option's code runs in it. null for any other path, an unrecorded topic's included, so hand-written
// pages still open.
export async function recordedPage(site, p) {
  const [, topic, kind] = /^\/prototype-([a-z0-9-]+)(\.html|\.stage\.html|\.demo)$/.exec(p) || [];
  const proto = topic ? (await readPrototypes(site)).find((r) => r.topic === topic) : null;
  if (!proto) return null;
  if (kind === '.html') return { template: PROTOTYPE_TEMPLATE, preview: false, html: () => prototypePage(site, proto) };
  return { template: STAGE_TEMPLATE, preview: true, html: () => prototypeStage(site, proto, kind === '.demo' ? 'demo' : 'framed') };
}
