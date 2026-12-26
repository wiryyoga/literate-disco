'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function chat(lang, msgs) {
  const col = {}, listeners = {};
  const esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  const ctx = {
    document: {
      documentElement: { lang }, getElementById: () => null,
      querySelector: () => ({ classList: { toggle() {} } }),
      addEventListener(type, fn) { listeners[type] = fn; },
    },
    window: {}, setInterval() {}, seen: new Set(), SHOWN: new WeakMap(), TTS: false, VOICES: [],
    cur: () => ({ msgs }), $: (id) => id === 'col' ? col : {}, esc, md: esc,
    uAtts: () => '', fsHtml: () => '', agHtml: () => '',
    MODELS: [],
    PremierArtifact: { latest: () => null }, PremierAssets: { ids: () => [] },
  };
  vm.createContext(ctx);
  // 04-render.js obrashchaetsya k PremierLogos: zatruzhajem modul osnovy, kak v chat-ui.test.js
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/core/model-logos.js'), 'utf8'), ctx, { filename: 'model-logos.js' });
  for (const name of ['02a-rich.js', '04-render.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/js', name), 'utf8'), ctx, { filename: name });
  }
  return {
    render() { ctx.renderChat(); return col.innerHTML; },
    toggle(key, open) { listeners.toggle({ target: { dataset: { key }, open } }); },
  };
}
const disclosure = (html) => html.match(/<details class="cv-request"[^>]*>.*?<\/details>/s)?.[0].replace(/>\s+</g, '><');

test('детали относятся только к завершённому ответу и сохраняют раскрытие при перерисовке', () => {
  const view = chat('ru', [
    { id: 'q', r: 'u', t: 'мой вопрос' },
    { id: 'a', r: 'a', t: 'мой ответ', m: 'Plus <β>', dur: 65000, diag: { outcome: 'complete', ms: 63000, charged: 500, tools: 3, model: 'internal-id', intent: 'internal-intent' } },
    { id: 'stream', r: 'a', t: '', live: true, pendingGen: 1 },
  ]);
  const html = view.render(), details = disclosure(html);
  assert.equal(html.match(/class="cv-request\b/g).length, 1);
  assert.doesNotMatch(details, / style=/);
  assert.match(details, /data-key="a:request"><summary>Детали запроса/);
  assert.match(details, /Статус<\/dt><dd>Выполнен/);
  assert.match(details, /Модель<\/dt><dd>Plus &lt;β&gt;/);
  assert.match(details, /Длительность<\/dt><dd>1 мин 05 с/);
  assert.match(details, /Вызовы инструментов<\/dt><dd>3/);
  assert.match(details, /Учтено в лимите<\/dt><dd>Да/);
  assert.doesNotMatch(details, /мой|internal|500|токен/i);
  view.toggle('a:request', true);
  assert.match(disclosure(view.render()), /data-key="a:request" open>/);
  view.toggle('a:request', false);
  assert.doesNotMatch(disclosure(view.render()), / open>/);
});

test('failures explain what to do without printing raw errors, provider data or refund promises', () => {
  const html = chat('en', [{ id: 'a', r: 'a', t: '', err: 'raw-debug: private-token', diag: {
    outcome: 'timeout', ms: 12000, charged: 0, id: 'private-id', model: 'private-route', provider: 'private-provider', prompt: 'private-input',
  } }]).render();
  const details = disclosure(html);
  assert.match(details, /<summary>Request details/);
  assert.match(details, /Status<\/dt><dd>Failed/);
  assert.match(details, /timed out.*Retry/);
  assert.match(details, /Duration<\/dt><dd>12s/);
  assert.match(details, /Counted toward quota<\/dt><dd>No/);
  assert.doesNotMatch(html, /raw-debug|private-|refund/i);
  assert.match(html, /class="errbox"/);
  assert.equal(html.match(/data-redo=/g).length, 1);
});

test('interruption, reconnection and stopping are separate from a completed reply', () => {
  const render = (fields) => chat('en', [{ id: 'a', r: 'a', t: 'partial', ...fields }]).render();
  const details = (fields) => disclosure(render(fields));
  const cut = render({ err: 'Соединение оборвалось — ответ не дошёл до конца.' });
  assert.match(cut, /partial<div class="errbox">.*data-copy="0"/s);
  assert.match(disclosure(cut), /Interrupted.*Connection lost/);
  assert.doesNotMatch(disclosure(cut), /partial/);
  assert.match(cut, /data-more="1">Continue response/);
  const pending = render({ pendingGen: 1, err: 'No connection' });
  assert.match(pending, /data-cuerr="resume">Check for reply/);
  assert.doesNotMatch(pending, /data-redo|data-more/);
  assert.match(details({ diag: { id: '1234deadbeef', firstTextMs: 425 } }), /Time to first text.*425 ms.*Request ID.*1234deadbeef/);
  assert.match(details({ pendingGen: 1, err: 'No connection' }), /Waiting to reconnect.*check for the reply/);
  assert.match(details({ cancelled: true }), /Stopped/);
  assert.match(details({ diag: { outcome: 'needs_clarification' } }), /Needs clarification/);
  assert.doesNotMatch(details({}), /Duration|quota|Model|token|Tool calls/i);
});

test('unknown errors and invalid usage fields do not become user-visible diagnostics', () => {
  const html = chat('ru', [{ id: 'a', r: 'a', t: '', err: '<raw error>', diag: {
    outcome: 'raw_unknown', ms: '6000', charged: null, tools: -1,
  } }]).render();
  assert.match(disclosure(html), /Не выполнен.*Не удалось получить ответ/);
  assert.doesNotMatch(html, /raw|Длительность|лимит|инструмент|возврат/i);
});
