'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, '../public', file), 'utf8');

test('chat links to real API sections in the same tab in both languages', () => {
  const dashboard = read('developers.js');
  for (const prefix of ['', 'en/']) {
    const html = read(prefix + 'chat.html');
    const links = [...html.matchAll(/<a href="\/developers#(\w+)" data-api-link>/g)].map(m => m[1]);
    assert.deepEqual(links, ['overview', 'usage', 'models', 'keys', 'logs', 'playground']);
    for (const name of links) assert.ok(dashboard.includes("['" + name + "',"));
    assert.ok(html.indexOf('composer-drafts.js') < html.indexOf('workspace-nav.js'));
    assert.ok(html.indexOf('workspace-nav.js') < html.indexOf('14-start.js'));
    assert.match(read(prefix + 'js/10-account.js'), /href="\/developers" data-api-link>/);
  }
  assert.match(dashboard, /tb-chat'\), href: '\/chat'/);
  assert.match(dashboard, /avatar core-avatar', href: '\/chat#account'/);
});

function chat(storage, user = 'alice') {
  const handlers = {};
  const listen = (name, fn) => { handlers[name] = fn; };
  const input = { value: '', addEventListener: listen };
  const env = {
    ME: { id: user }, S: { cur: 'a', proj: 'p', projects: [{ id: 'p' }], chats: [{ id: 'a' }, { id: 'b' }] },
    document: { documentElement: { lang: 'en' }, addEventListener: listen },
    sessionStorage: storage, window: { addEventListener: listen }, location: { hash: '' },
    PEND: [], PICK: null, $: id => id === 'q' ? input : {}, clearTimeout,
    micStop() {}, renderAtts() {}, renderPick() {}, renderSend() {}, grow() {}, toast() {}, persistLocal() {},
  };
  vm.createContext(env);
  vm.runInContext(read('js/composer-drafts.js') + '\n' + read('js/workspace-nav.js') + '\ncomposerDrafts.sync();', env);
  const leave = extra => {
    let prevented = false;
    handlers.click({ button: 0, target: { closest: () => true }, preventDefault: () => { prevented = true; }, ...extra });
    return !prevented;
  };
  return { env, input, handlers, leave };
}
function session() {
  const data = new Map();
  return { getItem: k => data.get(k) ?? null, setItem: (k,v) => data.set(k,v), removeItem: k => data.delete(k) };
}

test('return restores the selected chat and a just-typed draft once, scoped to the same user', () => {
  const storage = session();
  const first = chat(storage);
  first.env.S.cur = 'b';
  vm.runInContext('composerDrafts.sync()', first.env);
  first.input.value = 'A draft';
  first.env.PEND = [{ name: 'notes.txt' }];
  assert.ok(first.leave());
  assert.equal(chat(storage, 'bob').env.window.premierReturningToChat, undefined);
  const back = chat(storage);
  assert.equal(back.env.S.cur, 'b');
  assert.equal(back.input.value, 'A draft');
  assert.equal(back.env.PEND[0].name, 'notes.txt');
  assert.equal(back.env.window.premierReturningToChat, true);
  assert.equal(chat(storage).env.window.premierReturningToChat, undefined);
});

test('keep unsaved files in the current tab and respect modified clicks', () => {
  const storage = session(), first = chat(storage);
  first.env.PEND = [{ loading: true }];
  assert.equal(first.leave(), false);
  assert.equal(first.leave({ ctrlKey: true }), true);
  assert.equal(first.leave({ metaKey: true }), true);
  first.env.PEND = [];
  first.input.value = 'unsaved';
  storage.setItem = () => { throw new Error('quota exceeded'); };
  assert.equal(first.leave(), false);
  assert.equal(first.input.value, 'unsaved');
});
