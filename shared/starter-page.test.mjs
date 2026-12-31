// The page a new site starts with (starter/public/index.html): its scripts run in a mini DOM over a stub server.
// [A new page says why a message wasn't sent](../docs/adr/2026-12-30-2320-a-new-page-says-why-a-message-wasnt-sent.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { miniDom } from '../board/mini-dom.mjs';
import { TOO_LONG } from './request-body.mjs';

const read = (name) => fs.readFileSync(new URL(`../starter/public/${name}`, import.meta.url), 'utf8');
const settle = () => new Promise(setImmediate);
const answer = (status, body) => ({ ok: status < 400, status, json: async () => body ?? JSON.parse('') });

// → {box, why(), send(text, post)}: post is what the server does with that message, a response or a throw.
async function mount() {
  const listeners = [];
  const document = { currentScript: null, addEventListener() {} };
  const { Element } = miniDom(class {
    addEventListener(type, fn) { listeners.push({ target: this, type, fn }); }
  }, document);
  const body = document.body;
  body.innerHTML = /<body>([\s\S]*)<\/body>/.exec(read('index.html'))[1].replace(/<script[\s\S]*?<\/script>/g, '');
  document.createElement = (tag) => new Element(tag);
  document.getElementById = (id) => body.querySelector(`#${id}`);
  let post;
  const window = { document, URL, URLSearchParams, location: { href: 'http://x/new/' }, setTimeout: () => 0, clearTimeout() {}, fetch: async (_url, init) => (init?.method === 'POST' ? post() : answer(200, [])) };
  window.window = window;
  vm.createContext(window);
  vm.runInContext(read('claude.js'), window);
  vm.runInContext(/<script>([\s\S]*?)<\/script>/.exec(read('index.html'))[1], window);
  await settle();
  const box = body.querySelector('textarea');
  const form = body.querySelector('form');
  return {
    box,
    why: () => box.nextElementSibling.textContent,
    async send(text, does) {
      box.value = text;
      post = does;
      for (const l of listeners.filter((l) => l.target === form && l.type === 'submit')) l.fn({ preventDefault() {} });
      await settle();
    },
  };
}

test('a refused message stays in the box, with the reason beside it', async () => {
  const page = await mount();
  assert.equal(page.why(), '');
  await page.send('A very long one', () => answer(413, { error: TOO_LONG }));
  assert.equal(page.why(), `Not sent: ${TOO_LONG}`);
  assert.equal(page.box.value, 'A very long one');
});

test('a message that gets no reason back still says why it was not sent', async () => {
  const page = await mount();
  await page.send('Hello', () => { throw new TypeError('Failed to fetch'); });
  assert.equal(page.why(), 'Not sent: the site is out of reach.');
  await page.send('Hello', () => answer(403));
  assert.equal(page.why(), 'Not sent: the site answered 403.');
  assert.equal(page.box.value, 'Hello');
});

test('the reason goes once a message is sent', async () => {
  const page = await mount();
  await page.send('Hello', () => answer(413, { error: TOO_LONG }));
  await page.send('Shorter', () => answer(200, { id: 'e1' }));
  assert.equal(page.why(), '');
  assert.equal(page.box.value, '');
});
