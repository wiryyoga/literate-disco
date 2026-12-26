'use strict';
// Редизайн, шаг 7 — кабинет разработчика API (/developers): страница на системе Core, окна, уведомления и подсказки — CoreUI,
// стили — только токены, разметку по-прежнему строит developers.js со своими классами.
// node --test tests/core-dev.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const noComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

test('шаг 7: core-dev.css — только токены Core, без своего размытия и без cursor:pointer', () => {
  const css = noComments(read('public/core/core-dev.css'));
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i, 'нет литеральных цветов');
  assert.doesNotMatch(css, /\b(rgba?|hsla?)\(/i, 'нет цветов функциями');
  assert.doesNotMatch(css, /backdrop-filter/, 'размытие задаёт материал, а не этот файл');
  assert.doesNotMatch(css, /cursor:\s*pointer/, 'вместо cursor:pointer — var(--core-cursor-action)');
  assert.doesNotMatch(css, /\d(ms|s)\b(?![^;]*\))/, 'длительности — только токены');
  assert.doesNotMatch(css, /font(-size)?:\s*\d/, 'размеры шрифта — только токены');
  assert.doesNotMatch(css, /font-weight:\s*\d/, 'насыщенность — только токены');
  assert.doesNotMatch(css, /var\(--(?!core-|_)/, 'только токены --core-* и свои параметры (--_*)');
  assert.doesNotMatch(css, /Unbounded/i);
  // зацикленное движение — только «идёт работа» и только через --core-ambient: при «уменьшить движение» оно гаснет
  for (const m of css.matchAll(/animation:([^;}]*)infinite/g)) assert.match(m[1], /var\(--core-ambient\)/, 'цикл без --core-ambient: ' + m[0]);
  // токены, на которые опирается файл, существуют
  const tokens = read('public/core/core-tokens.css') + read('public/core/core-tools.css');
  for (const t of new Set([...css.matchAll(/var\((--core-[a-z0-9-]+)/g)].map((m) => m[1]))) {
    if (t === '--core-chart-h' || t === '--core-table-max') continue;
    assert.ok(tokens.includes(t + ':'), 'токен ' + t + ' определён');
  }
});

test('шаг 7: кабинет — страница на Core, старых стилей и чужих доменов нет', () => {
  const html = read('public/developers.html');
  assert.match(html, /^<!doctype html>\n<html lang="ru" class="core">/, 'класс core на <html>; lang="ru" первым — сервер меняет его на en');
  assert.match(read('server.js'), /page\.replace\('<html lang="ru"', '<html lang="en"'\)/, 'сервер по-прежнему отдаёт ту же страницу на английском');
  const status = read('public/status.html');
  for (const f of ['core-tokens.css', 'core-base.css', 'core-components.css', 'core-scene.css', 'core-tools.css']) {
    const re = new RegExp('href="/core/' + f.replace('.', '\\.') + '\\?v=(\\d+)"'), m = re.exec(html);
    assert.ok(m, 'подключён ' + f);
    assert.equal(m[1], re.exec(status)[1], f + ': та же версия, что на странице статуса');
  }
  assert.match(html, /core-tools\.css\?v=\d+"><link rel="stylesheet" href="\/core\/core-dev\.css\?v=\d+">/, 'core-dev.css — последним, после общего слоя');
  assert.match(html, /<script src="\/core\/core-ui\.js\?v=\d+" defer><\/script>\n<script src="\/developers\.js\?v=\d+" defer><\/script>/, 'CoreUI грузится раньше скрипта кабинета: тот зовёт его сразу');
  assert.doesNotMatch(html, /href="\/tokens\.css|href="\/developers\.css/, 'старые стили не подключены');
  assert.doesNotMatch(html, /https?:\/\/(?!www\.w3\.org)/, 'ничего с других доменов');
  assert.doesNotMatch(html, /\stitle="/, 'системных подсказок нет');
  assert.doesNotMatch(html, /style="/, 'встроенных стилей нет');
  assert.match(html, /<body>\n<div class="core-scene" aria-hidden="true"><\/div>/, 'сцена — первый элемент body');
  // материал — классами стекла в разметке; закреплённые части сообщают, где они стоят
  assert.match(html, /<header id="topbar" class="topbar core-glass core-glass--far core-glass--work" data-core-at="top"><\/header>/);
  assert.match(html, /<div class="tabbar core-glass core-glass--far core-glass--work" id="tabbar" data-core-at="top"><\/div>/);
  assert.match(html, /<aside id="side" class="side core-glass core-glass--far core-glass--work" data-core-at="left"><\/aside>/);
  for (const id of ['app', 'topbar', 'tabbar', 'side', 'main', 'dlg-root']) assert.match(html, new RegExp('id="' + id + '"'), 'id ' + id + ' на месте');
  for (const p of ['public/chat.html', 'public/status.html']) assert.doesNotMatch(read(p), /core-dev\.(css|js)/, p + ' не грузит файлы кабинета');
});

test('шаг 7: Ядро в кабинете — тихо, в правом верхнем углу, грузится после страницы', () => {
  const js = read('public/core/core-dev.js'), scene = /core-scene\.js\?v=(\d+)/.exec(read('public/core/core-status.js'))[1];
  assert.match(js, /addEventListener\('load', \(\) => idle\(/, 'сцена не мешает первой отрисовке');
  assert.match(js, new RegExp("s\\.src = '/core/core-scene\\.js\\?v=" + scene + "'"), 'та же версия сцены, что на странице статуса');
  assert.match(js, /Core\.pose\(\{ x: W \* 0\.88, y: H \* 0\.16, r: Math\.min\(W, H\) \* 0\.26, gain: 0\.8 \}\)/);
  assert.match(js, /Core\.pose\(\{ x: W \* 0\.92, y: H \* 0\.05, r: Math\.min\(W, H\) \* 0\.22, gain: 0\.7 \}\)/, 'на узком экране — меньше и тише');
  assert.doesNotMatch(js, /Core\.(set|say|state|think)/, 'состояния Ядра кабинет не трогает');
});

test('шаг 7: скрипт кабинета — кнопки и поля Core, классы скрипта сохранены', () => {
  const js = read('public/developers.js');
  // старые слова остаются в классе, рядом — класс компонента Core
  const bcls = new Function(js.match(/var BTN_CORE = \{[^\n]*\};\nfunction bcls\(words\) \{[\s\S]*?\n\}/)[0] + '; return bcls;')();
  assert.equal(bcls(), 'btn core-btn');
  assert.equal(bcls('pri lg'), 'btn core-btn pri core-btn--main lg core-btn--lg');
  assert.equal(bcls('sm ico danger'), 'btn core-btn sm core-btn--sm ico core-btn--icon danger core-btn--danger');
  assert.equal(bcls('copy-btn sm ghost-x'), 'btn core-btn copy-btn sm core-btn--sm ghost-x core-btn--quiet');
  assert.equal(bcls('xs'), 'btn core-btn xs core-btn--sm core-btn--icon');
  assert.doesNotMatch(js, /class: 'btn/, 'каждая кнопка собрана через bcls()');
  assert.doesNotMatch(js, /danger-solid/, 'опасная кнопка — текст и кромка, а не красная заливка');
  assert.doesNotMatch(js, /class: 'inp(?! core-input| mono core-input| sel core-input)/, 'каждое поле — core-input');
  // раздел — одна панель рабочего стекла; журнал — на стекле без размытия
  assert.ok(js.includes("h('div', { class: 'view view-' + name + ' core-glass core-glass--far core-pane ' + (name === 'logs' ? 'core-glass--flat' : 'core-glass--work') })"));
  // пустое состояние — остывшее мини-ядро; у модели — своё мини-ядро, у недоступной — тёмное
  assert.ok(js.includes("h('div', { class: 'empty core-empty' }, h('span', { class: 'core-mini core-mini--xl', 'data-core-cond': 'dark' })"));
  assert.ok(js.includes("h('div', { class: 'mc-top' }, PremierLogos.node(m)"));
  // статус запроса — метка своей формы и код словом, а не цветная точка
  assert.ok(js.includes("h('span', { class: 'core-state core-state--' + (tone || 'off') }, String(l.status))"));
  assert.ok(js.includes("class: 'rr-dot core-state core-state--' + (statusTone(l.status) || 'off'), role: 'img', 'aria-label': String(l.status)"));
  // ключ, показанный один раз, не переносится на новую строку
  assert.ok(js.includes("h('div', { class: 'core-secret core-secret--once', 'data-state': 'shown' }, keyEl)"));
  assert.ok(js.includes("class: 'once-k core-secret__value'"));
  // код — компонент Core
  assert.ok(js.includes("class: 'code core-code'") && js.includes("class: 'code-h core-code__head'"));
  // занятая кнопка — состояние Core
  assert.equal((js.match(/setAttribute\('aria-busy', 'true'\)/g) || []).length, 3);
  // сервер и API не менялись: адреса запросов прежние
  for (const u of ["'/api/dev/state'", "'/api/dev/usage?days=30'", "'/api/dev/keys'", "'/api/dev/logs'", "'/api/dev/playground'", "'/api/dev/clients'"]) assert.ok(js.includes(u), 'адрес ' + u);
});

test('шаг 7: кабинет — окна, уведомления и подсказки Core; системных подсказок нет', () => {
  const js = read('public/developers.js');
  // окно: разметка Core и CoreUI.dialog; своя оболочка, блокировка страницы и ловушка фокуса убраны
  assert.match(js, /class: 'dlg core-dialog__pane'/); assert.match(js, /class: 'dlg-ov core-dialog'/);
  assert.match(js, /CoreUI\.dialog\.open\(ov\)/); assert.match(js, /CoreUI\.dialog\.close\(ov, result\)/);
  for (const old of ["classList.add('dlg-open')", "setAttribute('inert'", 'toastsEl', 'appRoot']) assert.ok(!js.includes(old), 'убрано: ' + old);
  // прежние правила закрытия: Esc — всегда, щелчок по фону — только там, где разрешён
  assert.match(js, /var own = !o\.backdrop \|\| o\.noEsc;[^\n]*\n\s*if \(own\) ov\.setAttribute\('data-core-static', ''\);/);
  assert.match(js, /e\.key === 'Escape' && own && !o\.noEsc && !e\.defaultPrevented && CoreUI\.dialog\.top\(\) === ov/);
  // новое окно открывается после того, как закрылось предыдущее (иначе страница остаётся без прокрутки)
  assert.match(js, /dlgClosing = CoreUI\.dialog\.close\(ov, result\) \|\| dlgClosing;/);
  assert.match(js, /dlgClosing\.then\(function \(\) \{\n\s*if \(closed\) return;\n\s*opened = true;\n\s*CoreUI\.dialog\.open\(ov\);/);
  // опасное подтверждение: фокус на «Отмена»
  assert.match(js, /class: bcls\(o\.danger \? 'danger' : 'pri'\), 'data-autofocus': o\.danger \? null : ''/);
  assert.match(js, /class: bcls\(\), 'data-autofocus': o\.danger \? '' : null/);
  // уведомление — капсула Core
  assert.match(js, /function toast\(msg, tone, ms\) \{\n\s*CoreUI\.toast\(\{ text: msg, tone: /);
  // подсказки: атрибута title скрипт не ставит нигде, кроме заголовка окна в настройках openDialog
  const titles = [...js.matchAll(/(.{0,12})\btitle: /g)].map((m) => m[1]).filter((before) => !/Dialog\(\{ $/.test(before) && !/_$/.test(before));
  assert.deepEqual(titles, [], 'атрибут title остался: ' + titles.join(' | '));
  assert.doesNotMatch(js, /(?<!doc)\.title = /, 'свойство title у элементов не используется (doc.title — заголовок вкладки)');
  assert.ok((js.match(/'data-core-tip'/g) || []).length >= 20, 'подсказки переведены на data-core-tip');
  assert.doesNotMatch(js, /(^|[^.\w$])(?:window\.)?(confirm|prompt|alert)\s*\(/m, 'системных окон нет');
});

test('шаг 7: кабинет — одно янтарное действие на экран и на окно', () => {
  const js = read('public/developers.js');
  assert.ok(js.includes("emptyState('key', t('keys_empty_t'), t('keys_empty_d'), btn(t('keys_new'), { icon: 'plus', onclick:"), 'пустой список ключей повторяет «Новый ключ» из заголовка обычной кнопкой');
  assert.ok(js.includes("done = btn(t('done'), { onclick: function () { d.close('done'); } });"), 'в окне нового ключа главное действие — «Копировать»');
  assert.ok(js.includes("copyBtn(raw, { cls: 'pri', aria: t('copy_key') })"));
  const css = noComments(read('public/core/core-dev.css'));
  assert.doesNotMatch(css, /--core-heat-[1245]|--core-point-hot/, 'накал — только расход лимита и «идёт работа»');
  for (const m of css.matchAll(/([^{}]*)\{[^}]*var\(--core-(?:heat-3|caret)\)[^}]*\}/g)) assert.match(m[1], /\.meter i|\.pulse|\.typing i|\.caret/, 'накал вне лимита и работы: ' + m[1].trim());
});

test('кабинет: подсказка для фоновой модели учитывает нулевую стоимость, но не принимает null за ноль', () => {
  const js = read('public/developers.js');
  const cheapest = new Function(js.slice(js.indexOf('function cheapest('), js.indexOf('function defaultModel(')) + 'return cheapest;')();
  const free = { modelTier: 'free', cost_pct: 0 }, paid = { modelTier: 'standard', cost_pct: 0.7 };
  const unlimited = { modelTier: 'standard', cost_pct: null };
  assert.equal(cheapest([paid, free]), free);
  assert.equal(cheapest([free, paid]), free);
  assert.equal(cheapest([unlimited, free]), free);
  assert.equal(cheapest([unlimited]), null);
  assert.equal(cheapest([{ ultra: true, cost_pct: 0.1 }, paid]), paid);
});

test('кабинет: название без класса, исчерпанный лимит и расход ключа в RU и EN', () => {
  const js = read('public/developers.js');
  const block = (start, end) => js.slice(js.indexOf(start), js.indexOf(end, js.indexOf(start)));
  const helpers = new Function('LANG', 'chip', [
    block('var D = {', 'function dtf('),
    block('function modelChoice(', 'function agentChip('),
    block('function keyCapChip(', 'function metaItem('),
    block('function playgroundHint(', 'views.playground ='),
    'return { modelChoice, keyCapChip, playgroundHint };'
  ].join('\n'));
  for (const lang of ['ru', 'en']) {
    const ui = helpers(lang, (text) => ({ text, setAttribute(k, v) { this[k] = v; } }));
    assert.doesNotMatch(js,/tierChip\(|data-model-tier|modelTier\(/);
    for(const free of [false,true]) {
      const model={id:'model',available:true,free};
      assert.equal(ui.modelChoice(model),'model');
      assert.equal(ui.modelChoice({...model,name:'Alpha'}),'Alpha');
      assert.equal(ui.playgroundHint(model,{state:'full'}),free?'pg_free':'pg_full');
    }
    assert.equal(ui.playgroundHint({ free:false, cost_pct: null }, { unlimited: true }), 'usage_unlimited');
    assert.equal(ui.keyCapChip({ req_cap: 5, today_metered: 0, requests_today: 9 }).text,
      lang === 'ru' ? 'Лимит ключа: 0 из 5 за день' : 'Key cap: 0 of 5 today');
    assert.equal(ui.keyCapChip({ req_cap: null }), null);
  }
});

test('шаг 7: кабинет — версии файлов и старый английский кабинет', () => {
  const html = read('public/developers.html');
  assert.match(html, /\/developers\.js\?v=2026122031"/, 'developers.js изменён — версия поднята');
  assert.match(html, /\/core\/core-dev\.css\?v=4"/); assert.match(html, /\/core\/core-dev\.js\?v=2"/);
  // /en/developers.html сервер не отдаёт: адрес ведёт на общий кабинет с ?lang=en
  assert.match(read('server.js'), /\/\^\\\/en\\\/\(\?:chat\|login\|developers\)\\\.html\$\/\.test\(url\.pathname\)/);
});
