// [A focus outline shows only while the owner moves by keyboard](../docs/adr/2026-12-26-1305-a-focus-outline-shows-only-while-moving-by-keyboard.md):
// what public/keyboard-focus.js takes as moving by keyboard, over a stand-in page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function load() {
  const attributes = new Set();
  const listeners = {};
  const context = vm.createContext({
    document: { documentElement: { toggleAttribute: (name, on) => { if (on) attributes.add(name); else attributes.delete(name); } } },
    addEventListener: (type, fn, capture) => { assert.equal(capture, true, `${type} is heard before any handler can stop it`); (listeners[type] ||= []).push(fn); },
  });
  vm.runInContext(fs.readFileSync(new URL('./public/keyboard-focus.js', import.meta.url), 'utf8'), context);
  const fire = (type, event = {}) => { for (const fn of listeners[type] || []) fn(event); };
  // A target in a text box answers closest with itself.
  const target = (inBox = false) => ({ closest: () => (inBox ? {} : null) });
  return {
    keyboard: () => !attributes.has('data-pointer'),
    key: (key, inBox = false, type = 'keydown') => fire(type, { key, target: target(inBox) }),
    press: () => fire('pointerdown'),
    move: () => context.KeyboardFocus.on(),
  };
}

test('a page starts with nobody moving by keyboard', () => {
  assert.equal(load().keyboard(), false);
});

test('Tab and the arrow keys start it, any press ends it', () => {
  const p = load();
  for (const key of ['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) {
    p.key(key);
    assert.equal(p.keyboard(), true, key);
    p.press();
    assert.equal(p.keyboard(), false, `${key}, then a press`);
  }
});

test('other keys, and arrows moving a caret in a text box, do not start it; Tab out of one does', () => {
  const p = load();
  for (const key of ['Enter', ' ', 'Escape', 'a']) p.key(key);
  p.key('ArrowLeft', true);
  assert.equal(p.keyboard(), false);
  p.key('Tab', true);
  assert.equal(p.keyboard(), true);
});

// The Tab that moves the focus into a frame is pressed outside it, and only let go in it.
test('a Tab let go on the page starts it', () => {
  const p = load();
  p.key('Tab', false, 'keyup');
  assert.equal(p.keyboard(), true);
});

test('a board shortcut that moves the focus starts it', () => {
  const p = load();
  p.move();
  assert.equal(p.keyboard(), true);
});
