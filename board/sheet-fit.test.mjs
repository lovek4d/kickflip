// Every sheet and modal follows the phone's keyboard because it opened (ui-sheet.js openSheet), so none is missed. The
// sheets here are the ones every view's own markup draws, found on the page rather than listed, in a real Chrome with a
// stand-in visualViewport for the keyboard
// (docs/adr/2026-12-25-1047-a-sheet-fits-above-the-keyboard-and-only-a-pull-from-its-top-closes-it.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromeInstalled } from '../shared/test-helpers.mjs';
import { phoneChrome } from './phone-page.mjs';

const onPhone = phoneChrome();
const pub = fileURLToPath(new URL('./public/', import.meta.url));
// The app's own scripts, in its order.
const SCRIPTS = [...fs.readFileSync(`${pub}app.html`, 'utf8').matchAll(/<script src="\/_hub\/app\/([\w-]+\.js)"/g)].map((m) => m[1]);
const PAGE = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>
<script>
  const vv = Object.assign(new EventTarget(), { height: innerHeight, offsetTop: 0, scale: 1 });
  Object.defineProperty(window, 'visualViewport', { value: vv });
</script>
${SCRIPTS.map((f) => `<script src="${pub}${f}"></script>`).join('')}
<script>
  for (const view of Object.values(AppViews)) document.body.insertAdjacentHTML('beforeend', view.markup({}, {}));
  window.sheets = [...document.querySelectorAll('dialog.sheet, dialog.settings-modal')];
  window.view = (covered, slid = 0) => { vv.height = innerHeight - covered; vv.offsetTop = slid; vv.dispatchEvent(new Event('resize')); };
  window.fitted = (el) => [el.classList.contains('resized'), el.style.getPropertyValue('--view-height'), el.style.getPropertyValue('--view-top')];
  // Closes el and returns once its close event has been handled.
  window.shut = (el) => new Promise((done) => { el.addEventListener('close', () => done(), { once: true }); el.close(); });
</script></body></html>`;

const onPage = (fn) => onPhone(PAGE, async ({ tab }) => {
  const run = async (body) => {
    const { result, exceptionDetails } = await tab.cdp('Runtime.evaluate', { expression: `(async () => { ${body} })()`, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  await fn(run);
});

test('each sheet and modal a view draws is fitted to the keyboard while open and not after', { skip: !chromeInstalled }, async () => {
  await onPage(async (run) => {
    const found = await run(`
      const made = BoardUI.makeSheet({ id: 'madeSheet', labelledBy: 'x', html: '<input>' });
      await shut(made);
      const out = [];
      for (const el of [...sheets, made]) {
        document.body.append(el.isConnected ? '' : el);
        view(0);
        BoardUI.openSheet(el);
        view(300);
        const open = fitted(el);
        await shut(el);
        view(200);
        out.push({ id: el.id, box: Boolean(el.querySelector('input, textarea')), open, after: fitted(el) });
      }
      return out;`);
    assert.ok(found.filter((s) => s.box).length > 3, `found the sheets with a text box: ${found.map((s) => s.id)}`);
    for (const { id, open, after } of found) {
      assert.deepEqual(open, [true, '400px', '0px'], `${id} is fitted while open`);
      assert.deepEqual(after, open, `${id} no longer follows once closed`);
    }
  });
});

test('a sheet inside another’s markup gets its own values, and each stops at its own close', { skip: !chromeInstalled }, async () => {
  await onPage(async (run) => {
    const out = await run(`
      const modal = document.getElementById('boardSettingsModal'), inner = document.getElementById('renameBoardSheet');
      BoardUI.openSheet(modal);
      BoardUI.openSheet(inner);
      view(300, 40);
      const both = [fitted(modal), fitted(inner)];
      await shut(inner);
      view(200);
      return { both, after: [fitted(modal), fitted(inner)] };`);
    assert.deepEqual(out.both, [[true, '400px', '40px'], [true, '400px', '40px']]);
    assert.deepEqual(out.after, [[true, '500px', '0px'], [true, '400px', '40px']]);
  });
});

test('a sheet moved back to the top stops following at its close', { skip: !chromeInstalled }, async () => {
  await onPage(async (run) => {
    const out = await run(`
      const [a, b] = [sheets[0], sheets[1]];
      BoardUI.openSheet(a);
      BoardUI.openSheet(b);
      BoardUI.openSheet(a);
      await shut(a);
      view(300);
      return [fitted(a), fitted(b)];`);
    assert.deepEqual(out, [[false, '700px', '0px'], [true, '400px', '0px']]);
  });
});
