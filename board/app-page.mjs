// The board's page for the browser tests: app.html's own <html> tag, metas, stylesheets and scripts, each in its order,
// around what a test runs in it, and the server that answers it.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIRS = ['./public/', '../shared/', '../starter/public/'].map((dir) => fileURLToPath(new URL(dir, import.meta.url)));
const APP = fs.readFileSync(path.join(DIRS[0], 'app.html'), 'utf8');
const fileOf = (name) => DIRS.map((dir) => path.join(dir, name)).find((f) => fs.existsSync(f) && fs.statSync(f).isFile());

const [HTML] = /** @type {RegExpExecArray} */ (/<html [^>]*>/.exec(APP));
const METAS = [...APP.matchAll(/<meta [^>]*>/g)].map(([tag]) => tag).join('');
const STYLES = [...APP.matchAll(/<link rel="stylesheet" href="\/_hub\/(?:app\/)?([\w-]+\.css)/g)].map((m) => m[1]);
const LISTED = [...APP.matchAll(/<script src="\/_hub\/app\/([\w-]+\.js)"/g)].map((m) => m[1]);
// But shell.js, which a test mounts the board in place of, attach.js, whose uploads it stubs, and claude.js, the starter's,
// unless the test talks to its server through it.
const scripts = (claude) => LISTED.filter((f) => !['shell.js', 'attach.js', ...(claude ? [] : ['claude.js'])].includes(f));

// A script for a page's head that reports the first error thrown as the page's <pre id="probe">, so chrome.probe fails at
// once rather than timing out.
export const REPORT_THROWS = `<script>addEventListener('error', (e) => { if (!document.getElementById('probe')) document.documentElement.append(Object.assign(document.createElement('pre'), { id: 'probe', textContent: JSON.stringify({ error: e.message + ' at ' + e.filename + ':' + e.lineno }) })); });</script>`;

/**
 * → the page's HTML. run is a function whose source runs in the page, on args, once the scripts have; head goes in after
 * the stylesheets, and claude adds the real claude.js.
 * @param {Function} run @param {{args?: any[], head?: string, claude?: boolean}} [options]
 */
export const appPage = (run, { args = [], head = '', claude = false } = {}) => `<!doctype html>${HTML.replace('{{build}}', 'test').replace('{{shape}}', '1')}<head>${METAS}
${STYLES.map((f) => `<link rel="stylesheet" href="/app/${f}">`).join('\n')}${head}</head><body>
${scripts(claude).map((f) => `<script src="/app/${f}"></script>`).join('\n')}
<script>(${run})(${args.map((arg) => JSON.stringify(arg).replace(/</g, '\\u003c')).join(', ')})</script></body></html>`;

/**
 * Serves a test's pages: answer returns the HTML of the page at a path, true when it answered the request itself, or
 * nothing, for the app's own file of that name.
 * @param {(pathname: string, req: http.IncomingMessage, res: http.ServerResponse) => any} answer
 * @returns {Promise<{origin: string, close: () => void}>}
 */
export async function servePages(answer) {
  const server = http.createServer(async (req, res) => {
    const { pathname } = new URL(req.url || '/', 'http://x');
    const page = await answer(pathname, req, res);
    if (page === true) return;
    if (page) { res.setHeader('content-type', 'text/html'); res.end(page); return; }
    const file = fileOf(path.basename(pathname));
    if (!file) { res.writeHead(404).end(); return; }
    res.setHeader('content-type', { '.js': 'text/javascript', '.css': 'text/css' }[path.extname(file)] || 'application/octet-stream');
    res.end(fs.readFileSync(file));
  });
  await new Promise((ok) => { server.listen(0, '127.0.0.1', () => ok(null)); });
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  return { origin: `http://127.0.0.1:${port}`, close: () => { server.closeAllConnections(); server.close(); } };
}
