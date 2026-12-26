'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '../public', file), 'utf8');

function workspace(selector, storage, reduced = false) {
  const attrs = {}, events = {}, idle = [];
  const root = {
    getAttribute: key => attrs[key] ?? null, hasAttribute: key => key in attrs,
    setAttribute: (key, value) => { attrs[key] = value; }, removeAttribute: key => { delete attrs[key]; },
    addEventListener() {}, style: { setProperty() {} }
  };
  const window = {
    document: { documentElement: root, readyState: 'loading', querySelector: s => s === selector ? {} : null, addEventListener() {} },
    localStorage: { getItem: key => storage[key], setItem: (key, value) => { storage[key] = value; } },
    matchMedia: q => ({ matches: reduced && q.includes('reduced-motion') }),
    addEventListener: (name, fn) => { events[name] = fn; }, requestIdleCallback: fn => idle.push(fn),
    setTimeout() {}, clearTimeout() {}, performance: { now: () => 0 }
  };
  window.window = window;
  vm.runInNewContext(read('core/core-scene.js'), window);
  return { core: window.Core, attrs, events, idle };
}

test('режим производительности сохраняется в чате и кабинете, не меняя главную и настройки системы', () => {
  const storage = {}, chat = workspace('#chat #col', storage, true);
  assert.equal(chat.core.performanceMode(), false);
  chat.core.performanceMode(true);
  assert.equal(chat.attrs['data-core-motion'], 'reduce');
  assert.equal(chat.attrs['data-core-transparency'], 'reduce');
  const api = workspace('#app #tabbar', storage);
  api.events.load();
  assert.equal(api.core.info().reason, 'performance');
  assert.equal(api.idle.length, 0, 'при запуске не создаём WebGL');
  const home = workspace(null, storage);
  assert.equal(home.core.info().still, false);
  assert.equal(home.attrs['data-core-transparency'], undefined);
  chat.core.performanceMode(false);
  assert.equal(chat.core.info().still, true, 'системное уменьшение движения остаётся');
  api.events.storage({ key: 'premier:performance', newValue: '0' });
  assert.equal(api.attrs['data-core-transparency'], undefined);
  assert.equal(api.idle.length, 1, 'отложенный запуск после отключения режима');
  assert.equal(api.core.info().still, true, 'кабинету нужен только неподвижный кадр');
  assert.equal(workspace('#chat #col', storage).core.info().still, false);
});

test('кеш статики ограничен, сохраняет офлайн-страницу и не скачивает неизменные версии повторно', async () => {
  const origin = 'https://example.test', entries = new Map(), events = {};
  const req = path => new Request(origin + path);
  const cache = {
    keys: async () => [...entries.keys()].map(url => new Request(url)),
    match: async r => entries.get(r.url), delete: async r => entries.delete(r.url),
    put: async (r, res) => entries.set(r.url, res)
  };
  for (const p of ['/offline.html', '/icons/icon-192.png', ...Array.from({ length: 140 }, (_, i) => '/js/' + i + '.js')]) entries.set(req(p).url, {});
  let downloads = 0;
  vm.runInNewContext(read('sw.js'), {
    self: { addEventListener: (name, fn) => { events[name] = fn; }, clients: { claim() {} } },
    location: { origin }, URL, Response, caches: { keys: async () => [], open: async () => cache },
    fetch: async () => { downloads++; return { type: 'basic', ok: true, clone() { return this; } }; }
  });
  async function fire(name, path) {
    const pending = [];
    events[name]({ request: req(path), waitUntil: task => pending.push(task), respondWith: task => pending.push(task) });
    await Promise.all(pending);
  }
  await fire('activate', '/');
  assert.equal(entries.size, 130);
  await fire('fetch', '/js/chat.js?v=1');
  await fire('fetch', '/js/chat.js?v=2');
  await fire('fetch', '/js/chat.js?v=2');
  await fire('fetch', '/api/private.js');
  assert.equal(downloads, 2);
  assert.equal(entries.size, 130);
  assert.equal(entries.has(req('/js/chat.js?v=1').url), false);
  for (const p of ['/offline.html', '/icons/icon-192.png', '/js/chat.js?v=2']) assert.ok(entries.has(req(p).url), p);
});
