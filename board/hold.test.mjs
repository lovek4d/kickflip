// docs/adr/2026-12-02-0436-one-press-and-hold-module.md: the press-and-hold module (public/hold.js) on a mini DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { miniDom } from './mini-dom.mjs';

function mounted({ ask = async () => false } = {}) {
  let listeners = [];
  class Target {
    addEventListener(type, fn) { listeners.push({ target: this, type, fn }); }
    removeEventListener(type, fn) { listeners = listeners.filter((l) => !(l.target === this && l.type === type && l.fn === fn)); }
  }
  const document = new Target();
  miniDom(Target, document);
  document.body.innerHTML = '<div id="root"><button type="button" class="go" data-pid="7"><span class="hold-fill"></span>Stop</button><button type="button" class="other">Other</button></div><button type="button" class="go" id="outside">Stop</button>';
  const win = { document, setTimeout, clearTimeout };
  vm.createContext(win);
  vm.runInContext(fs.readFileSync(new URL('./public/hold.js', import.meta.url), 'utf8'), win);
  const root = document.body.querySelector('#root');
  const fired = [];
  const toasts = [];
  const off = win.BoardHold.attach(root, { selector: 'button.go', words: 'Hold to stop', fire: (b) => fired.push(b.dataset.pid), ask, toast: (t) => toasts.push(t) });
  const fire = async (target, type, extra = {}) => {
    const ev = { type, target, button: 0, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...extra };
    for (let n = target; n; n = n.parentNode) for (const l of listeners.filter((x) => x.target === n && x.type === type)) await l.fn(ev);
    for (const l of listeners.filter((x) => x.target === document && x.type === type && target !== document)) await l.fn(ev);
    return ev;
  };
  const button = root.querySelector('button.go');
  return { win, root, button, fired, toasts, off, fire, document, listeners: () => listeners };
}

test('a held press runs the action after HOLD_MS and toasts nothing; letting go sooner runs nothing and toasts the hold words', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const p = mounted();
  const ms = p.win.BoardHold.HOLD_MS;
  assert.equal(ms, 900);

  const down = await p.fire(p.button, 'pointerdown');
  assert.ok(down.defaultPrevented);
  assert.ok(p.button.classList.contains('holding'), 'the fill grows while held');
  t.mock.timers.tick(ms - 1);
  assert.deepEqual(p.fired, []);
  await p.fire(p.button, 'pointerup');
  assert.deepEqual(p.fired, [], 'let go one millisecond early: nothing runs');
  assert.deepEqual(p.toasts, ['Hold to stop']);
  assert.ok(!p.button.classList.contains('holding'));
  t.mock.timers.tick(ms);
  assert.deepEqual(p.fired, [], 'the cancelled timer never fires');

  await p.fire(p.button, 'pointerdown');
  t.mock.timers.tick(ms);
  assert.deepEqual(p.fired, ['7']);
  assert.ok(!p.button.classList.contains('holding'));
  await p.fire(p.button, 'pointerup');
  assert.deepEqual(p.toasts, ['Hold to stop'], 'letting go after it ran says nothing');

  // The pointer leaving the button cancels it; a pointerout into its own fill doesn't.
  await p.fire(p.button, 'pointerdown');
  await p.fire(p.button, 'pointerout', { relatedTarget: p.button.querySelector('.hold-fill') });
  assert.ok(p.button.classList.contains('holding'));
  await p.fire(p.button, 'pointerout', { relatedTarget: p.root });
  t.mock.timers.tick(ms);
  assert.deepEqual(p.fired, ['7']);
  assert.deepEqual(p.toasts, ['Hold to stop', 'Hold to stop']);

  // A secondary button, another button, or one outside root holds nothing; the long-press menu stays shut on it.
  await p.fire(p.button, 'pointerdown', { button: 2 });
  await p.fire(p.root.querySelector('.other'), 'pointerdown');
  await p.fire(p.document.body.querySelector('#outside'), 'pointerdown');
  t.mock.timers.tick(ms);
  assert.deepEqual(p.fired, ['7']);
  assert.ok((await p.fire(p.button, 'contextmenu')).defaultPrevented);
});

test('Space or Enter held holds it, a key repeat never restarts it, and an early key-up toasts', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const p = mounted();
  const ms = p.win.BoardHold.HOLD_MS;
  assert.ok((await p.fire(p.button, 'keydown', { key: 'Enter' })).defaultPrevented, 'Enter would click it');
  t.mock.timers.tick(ms - 100);
  await p.fire(p.button, 'keydown', { key: 'Enter', repeat: true });
  t.mock.timers.tick(100);
  assert.deepEqual(p.fired, ['7'], 'the repeat kept the first press going');
  assert.ok((await p.fire(p.button, 'keyup', { key: 'Enter' })).defaultPrevented);
  assert.deepEqual(p.toasts, []);

  await p.fire(p.button, 'keydown', { key: ' ' });
  t.mock.timers.tick(300);
  await p.fire(p.button, 'keyup', { key: ' ' });
  t.mock.timers.tick(ms);
  assert.deepEqual(p.fired, ['7']);
  assert.deepEqual(p.toasts, ['Hold to stop']);

  assert.equal((await p.fire(p.button, 'keydown', { key: 'a' })).defaultPrevented, false);
});

test('a click no pointer or key made asks first; a pointer click does nothing; off removes every listener', async () => {
  const answers = [false, true];
  const p = mounted({ ask: async () => answers.shift() });
  await p.fire(p.button, 'click', { detail: 0 });
  assert.deepEqual(p.fired, [], 'declined');
  await p.fire(p.button, 'click', { detail: 0 });
  assert.deepEqual(p.fired, ['7'], 'confirmed');
  await p.fire(p.button, 'click', { detail: 1 });
  assert.deepEqual(p.fired, ['7'], 'a tap is not a hold');
  p.off();
  assert.deepEqual(p.listeners(), []);
});
