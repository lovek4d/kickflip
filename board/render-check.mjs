// docs/adr/2026-11-07-0900-a-prototype-question-publishes-only-when-every-take-renders.md
// Loads every option of a recorded prototype in headless Chrome, at phone and desktop width, from the stage and the demo the
// board serves, sandboxed as the board serves it (docs/adr/2026-11-18-0523-previews-run-in-a-sandboxed-opaque-origin.md), and refuses naming each option that throws, logs a console error or leaves its stage empty or, on a stage with the board's look, hides a box at one of the two widths.
// It also switches the one page of a prototype's options through each and back (checkSwitches).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromePath, ChromeStartError, openTab, startChrome } from '../shared/chrome.mjs';
import { runDir } from '../shared/run-dir.mjs';
import { BoardError } from './checks.mjs';
import { readPrototypes } from './prototypes.mjs';
import { SANDBOX, SANDBOX_MODULE, demoPath, plainStage, prototypeStage, stagePath } from './prototype-page.mjs';

const board = path.dirname(fileURLToPath(import.meta.url));
const WIDTHS = [390, 1280];
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
// Resolves once the page has drawn, read after its load event: a stage once the kit's first option has drawn
// (prototype-kit.js drawn), which can follow the load event since the option is a dynamic import; a visual at once.
// The task after it lets an error the drawing left unhandled reach the problems first. No clock decides it
// (docs/adr/2026-11-13-2233-render-check-reads-a-page-once-it-has-drawn.md).
const DRAWN = `(async () => { await globalThis.PrototypeKit?.drawn; await new Promise((resolve) => setTimeout(resolve)); })()`;
// Whether the stage shows anything: words, or a box with a size. An option can hide all of a page the options share.
const STAGE = `(() => {
  const stage = document.getElementById('stage');
  return Boolean(stage) && (Boolean(stage.innerText.trim()) || [...stage.querySelectorAll('*')].some((el) => { const { width, height } = el.getBoundingClientRect(); return width > 0 && height > 0; }));
})()`;
// Each element of the stage, by position: null where it is shown, else the name an option's author knows it by.
const HIDDEN = `[...document.querySelectorAll('#stage *')].map((e) => getComputedStyle(e).display !== 'none' ? null : (e.getAttribute('class') || '').trim().split(/\\s+/).filter(Boolean).map((c) => '.' + c).join('') || e.localName)`;

// The board server's static roots, minus the hub's, with the page under check, html() at /<page>, and the site's own files
// sandboxed as it serves them. → {url, close}, url the page's
async function servePage(site, page, html) {
  const roots = [path.join(site, 'public'), path.join(board, 'public'), path.join(board, '..', 'starter', 'public'), path.join(board, '..', 'shared')];
  const server = http.createServer(async (req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    // The hub's own /_hub/ files (hub/hub.mjs), from the folders they live in.
    const icon = /^\/_hub\/(icon-(?:180|192|512)\.png)$/.exec(p);
    if (icon) {
      res.writeHead(200, { 'content-type': types['.png'] }).end(await fsp.readFile(path.join(board, '..', 'hub', icon[1])));
      return;
    }
    if (['/_hub/kickflip.png', '/_hub/hub.css', '/_hub/colors.css'].includes(p)) p = p.slice('/_hub'.length);
    if (p === `/${page}`) { res.writeHead(200, { 'content-type': types['.html'], ...SANDBOX }).end(await html()); return; }
    for (const root of roots) {
      const file = path.resolve(root, `.${p}`);
      if (file.startsWith(root + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
        const ext = path.extname(file);
        const own = root === roots[0] ? { ...SANDBOX, ...(ext === '.js' ? SANDBOX_MODULE : {}) } : {};
        res.writeHead(200, { 'content-type': types[ext] || 'application/octet-stream', ...own }).end(await fsp.readFile(file));
        return;
      }
    }
    res.writeHead(p === '/favicon.ico' ? 204 : 404).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}/${page}`, close: () => server.close() };
}

const described = (ex) => ex.exception?.description?.split('\n')[0] || ex.text;

// Resolves once the page at url has drawn in a screen of this size.
async function openAt({ cdp, on }, url, { width, height = 900, scale = 1 }) {
  await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: width < 600 });
  const loaded = new Promise((resolve) => { const stop = on((m) => { if (m.method === 'Page.loadEventFired') { stop(); resolve(); } }); });
  await cdp('Page.navigate', { url });
  await loaded;
  await cdp('Runtime.evaluate', { expression: DRAWN, awaitPromise: true });
}

// Runs act on the tab's page. → [problem] for each error the page has meanwhile, then each act returns
async function problemsOf({ on }, act) {
  const problems = [];
  const off = on((m) => {
    if (m.method === 'Runtime.exceptionThrown') problems.push(described(m.params.exceptionDetails));
    else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') problems.push(`console error: ${m.params.args.map((a) => a.value ?? a.description).join(' ').split('\n')[0]}`);
    // The browser asks every site for /favicon.ico on its own, so a site without one still draws.
    else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && m.params.entry.source !== 'javascript' && !/\/favicon\.ico$/.test(m.params.entry.url || '')) problems.push(`${m.params.entry.text}${m.params.entry.url ? ` ${m.params.entry.url}` : ''}`);
  });
  try { problems.push(...await act()); } finally { off(); }
  return [...new Set(problems)];
}
const valueOf = async ({ cdp }, expression) => (await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;

// → [problem] for the page at url at this width, [] when it draws.
const checkPage = (tab, url, width, drawn = STAGE) => problemsOf(tab, async () => {
  await openAt(tab, url, { width });
  if (await valueOf(tab, drawn)) return [];
  return [drawn === STAGE ? 'renders an empty stage' : 'renders an empty page'];
});

// [A prototype's options are one page](../docs/adr/2026-12-31-2340-a-prototypes-options-are-one-page.md)
// In the page: window.fieldsNow(), each text field of the stage as [who, field], who what it is known by in every option,
// its id, name or label, else its place, and a count telling apart those that share one.
const FIELDS = `window.fieldsNow = () => {
  const seen = new Map();
  return [...document.querySelectorAll('#stage :is(textarea, input:not([type]), input[type="text"], input[type="search"], input[type="email"], input[type="url"], input[type="tel"], input[type="password"])')]
    .filter((field) => !field.disabled && !field.readOnly).map((field) => {
      const name = field.id || field.name || field.getAttribute('aria-label') || field.placeholder;
      const place = () => { const path = []; for (let at = field.parentElement; at && at.id !== 'stage'; at = at.parentElement) path.unshift(at.localName); return path.join(' > '); };
      const known = field.localName + ' ' + (name ? '"' + name + '"' : 'in ' + (place() || 'the stage'));
      const n = (seen.get(known) || 0) + 1;
      seen.set(known, n);
      return [n > 1 ? known + ' (' + n + ')' : known, field];
    });
}`;
// In the page: types words in every text field, and keeps which hold them once the page has taken them in.
const typed = (words) => `(async () => {
  for (const [, field] of fieldsNow()) {
    if (!field.isConnected) continue;
    field.value = ${JSON.stringify(words)};
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }
  await new Promise((resolve) => setTimeout(resolve));
  window.typedIn = fieldsNow().filter(([, field]) => field.value === ${JSON.stringify(words)}).map(([who]) => who);
})()`;
// In the page: switches to option key. → who each field is that was typed in, is still there and no longer holds the words
const switched = (key, words) => `(async () => {
  await PrototypeKit.show(${JSON.stringify(key)});
  await new Promise((resolve) => setTimeout(resolve));
  const now = new Map(fieldsNow());
  return typedIn.filter((who) => now.has(who) && now.get(who).value !== ${JSON.stringify(words)});
})()`;
// → [problem] for the one page of all the options, keys, switched through each and back at this width.
async function checkSwitches(tab, url, keys, width) {
  await openAt(tab, `${url}?variant=${keys[0]}`, { width });
  await valueOf(tab, FIELDS);
  const found = [];
  const path = [...keys, ...keys.slice(0, -1).reverse()];
  for (let i = 1; i < path.length; i++) {
    const [from, to] = [path[i - 1], path[i]];
    const words = `Typed ${i}`;
    const problems = await problemsOf(tab, async () => {
      await valueOf(tab, typed(words));
      const lost = await valueOf(tab, switched(to, words)) ?? [];
      return [...lost.map((who) => `${who} loses what was typed in it`), ...(await valueOf(tab, STAGE) ? [] : ['leaves an empty stage'])];
    });
    found.push(...problems.map((p) => `option ${from} to ${to} at ${width}px: ${p}`));
  }
  return found;
}

// → [problem] for each stage element hidden at one of the two widths and shown at the other. Only a stage with the board's
// look is checked, whose stylesheets can hide a box the option means to show; on a plain one only the design's own rules do.
function hiddenAtOneWidth(hidden) {
  const [narrow, wide] = hidden;
  const found = [];
  for (let i = 0; i < Math.min(narrow.length, wide.length); i++) {
    if (narrow[i] && !wide[i]) found.push(`${narrow[i]} is hidden at ${WIDTHS[0]}px and shown at ${WIDTHS[1]}px`);
    if (wide[i] && !narrow[i]) found.push(`${wide[i]} is hidden at ${WIDTHS[1]}px and shown at ${WIDTHS[0]}px`);
  }
  return [...new Set(found)];
}

// Runs fn on a tab of the Chrome that KICKFLIP_RENDER_CHROME_PORT names, which its caller owns (a test file shares one
// across its checks), else of a Chrome of its own.
async function withChrome(fn) {
  const shared = process.env.KICKFLIP_RENDER_CHROME_PORT;
  if (!shared && !fs.existsSync(chromePath())) throw new BoardError(`the render check needs Chrome; none at ${chromePath()}, set CHROME to its path`);
  const dir = shared ? null : await fsp.mkdtemp(path.join(runDir(), 'render-check-'));
  let chrome;
  let tab;
  try {
    try {
      chrome = shared ? { port: shared, stop: async () => {} } : await startChrome(dir);
      tab = await openTab(chrome.port);
    } catch (e) {
      if (e instanceof ChromeStartError) throw new BoardError(`the render check ${e.message}`);
      throw e;
    }
    await tab.cdp('Runtime.enable');
    await tab.cdp('Log.enable');
    await tab.cdp('Page.enable');
    return await fn(tab);
  } finally {
    await tab?.close();
    await chrome?.stop();
    if (dir) await fsp.rm(dir, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
  }
}

// Throws a BoardError listing each failing option and width, or returns when every option of prototype topic renders.
export async function checkOptionsRender(site, topic) {
  const proto = (await readPrototypes(site)).find((p) => p.topic === topic);
  const stage = await servePage(site, stagePath(topic), () => prototypeStage(site, proto));
  const demo = await servePage(site, demoPath(topic), () => prototypeStage(site, proto, 'demo'));
  try {
    const failures = await withChrome(async (chrome) => {
      const found = [];
      for (const { key } of proto.options) {
        const hidden = [];
        for (const width of WIDTHS) {
          const problems = await checkPage(chrome, `${stage.url}?variant=${key}`, width);
          found.push(...problems.map((p) => `option ${key} at ${width}px: ${p}`));
          hidden.push((await chrome.cdp('Runtime.evaluate', { expression: HIDDEN, returnByValue: true })).result.value || []);
          // One that already fails in its viewer would fail the same way here.
          if (!problems.length) found.push(...(await checkPage(chrome, `${demo.url}?variant=${key}`, width)).map((p) => `option ${key} full screen at ${width}px: ${p}`));
        }
        if (!plainStage(proto)) for (const p of hiddenAtOneWidth(hidden)) found.push(`option ${key}: ${p}`);
      }
      // A page that already fails to load would fail the same way here.
      if (proto.design && proto.options.length > 1 && !found.length) {
        for (const width of WIDTHS) found.push(...await checkSwitches(chrome, stage.url, proto.options.map((o) => o.key), width));
      }
      return found;
    });
    if (failures.length) throw new BoardError(`prototype ${topic} does not render, so its question is not published; fix ${proto.design ? 'its file' : 'the option files'} and ask again:\n${failures.join('\n')}`);
  } finally { stage.close(); demo.close(); }
}

// [Linear shows a task's messages, questions and prototypes, each as a comment of its own](../docs/adr/2026-12-26-0544-linear-shows-a-tasks-messages-each-as-a-comment-of-its-own.md)
// The pictures a page's Linear comment holds, as [{alt, png}]: a recorded prototype's options, those of keys when given,
// each as the whole of a phone's screen, and the top of a visual at link.
const shot = async (tab, url, size) => {
  await openAt(tab, url, { ...size, scale: 2 });
  return Buffer.from((await tab.cdp('Page.captureScreenshot', { format: 'png' })).data, 'base64');
};
/** @param {string} site @param {{topic?: string, keys?: string[], link?: string, title?: string}} page */
export async function pagePictures(site, { topic, keys, link, title }) {
  const proto = topic && (await readPrototypes(site)).find((p) => p.topic === topic);
  if (topic && !proto) throw new BoardError(`no prototype "${topic}" is recorded`);
  const { url, close } = proto ? await servePage(site, demoPath(topic), () => prototypeStage(site, proto, 'demo'))
    : await servePage(site, link, () => fsp.readFile(path.join(site, 'public', link)));
  try {
    return await withChrome(async (tab) => {
      if (!proto) return [{ alt: title, png: await shot(tab, url, { width: 900, height: 1100 }) }];
      const pictures = [];
      for (const { key, label } of proto.options.filter((o) => !keys || keys.includes(o.key))) {
        pictures.push({ alt: proto.options.length > 1 ? `${key}. ${label}` : proto.title, png: await shot(tab, `${url}?variant=${key}`, { width: 390, height: 844 }) });
      }
      return pictures;
    });
  } finally { close(); }
}

// docs/adr/2026-12-05-0243-an-artifact-is-checked-to-scroll-and-publishes-as-a-claude-artifact.md
// docs/adr/2026-12-09-0341-visuals-are-visuals-again-and-publish-goes.md
// What keeps a visual page from reading to its end on a screen this wide: a modal dialog left open, a page that
// does not scroll to its bottom (overflow hidden on html or body, a sheet's scroll lock), or one wider than the screen.
const READS = `(() => {
  const d = document.documentElement;
  const found = [];
  if (document.querySelector('dialog:modal')) found.push('a modal dialog is open over it, so the page under it does not scroll');
  const end = d.scrollHeight - d.clientHeight;
  const locked = [d, document.body].some((e) => e && ['hidden', 'clip'].includes(getComputedStyle(e).overflowY));
  if (end > 1 && locked) found.push('it does not scroll to its end: overflow is hidden on html or body');
  else if (end > 1) {
    scrollTo({ top: d.scrollHeight, behavior: 'instant' });
    if (scrollY < end - 1) found.push('it does not scroll to its end: ' + Math.round(scrollY) + ' of ' + end + 'px');
  }
  if (d.scrollWidth > d.clientWidth + 1) found.push('it runs ' + (d.scrollWidth - d.clientWidth) + 'px wider than the screen');
  return found;
})()`;

// Throws a BoardError naming each width and what keeps the visual page at file from reading to its end there, or
// returns when it scrolls to its end at both widths, opens no dialog and throws nothing. It loads from a folder as deep as
// visual add places it in, so its links to the board's stylesheets answer as they will there
// (docs/adr/2026-12-21-0505-a-visual-draws-with-the-boards-live-stylesheets.md).
export async function checkVisualReads(site, file) {
  const { url, close } = await servePage(site, 'visuals/check/page.html', () => fsp.readFile(file));
  try {
    const failures = await withChrome(async (chrome) => {
      const found = [];
      for (const width of WIDTHS) {
        const problems = await checkPage(chrome, url, width, `(document.body?.innerHTML || '').trim()`);
        problems.push(...(await chrome.cdp('Runtime.evaluate', { expression: READS, returnByValue: true })).result.value);
        for (const p of problems) found.push(`at ${width}px: ${p}`);
      }
      return found;
    });
    if (failures.length) throw new BoardError(`${path.basename(file)} does not read to its end, so it is not placed; fix it and add it again:\n${failures.join('\n')}`);
  } finally { close(); }
}
