'use strict';
// Редизайн, шаг 7 — панель управления (/panelp) на системе Core: стили core-admin.css, каркас panel.html,
// модули public/admin/*.js без системных окон и подсказок title, поверхности по роли.
// node --test tests/core-admin.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const noComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
// код без строк-комментариев и без хвостовых комментариев (в комментариях слова confirm и alert встречаются законно)
const code = (js) => js.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).map((l) => l.replace(/\s\/\/ .*$/, '')).join('\n');
const modules = () => fs.readdirSync(path.join(root, 'public/admin')).filter((n) => n.endsWith('.js')).sort();
const panel = () => read('public/panel.html');

test('шаг 7: core-admin.css — только токены Core, без своего размытия и без cursor:pointer', () => {
  const css = noComments(read('public/core/core-admin.css'));
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i, 'нет литеральных цветов');
  assert.doesNotMatch(css, /\b(rgba?|hsla?)\(/, 'нет rgb()/hsl()');
  assert.doesNotMatch(css, /backdrop-filter/, 'размытие задаёт материал (классы core-glass), а не этот файл');
  assert.doesNotMatch(css, /cursor:\s*pointer/, 'вместо cursor:pointer — var(--core-cursor-action)');
  assert.doesNotMatch(css, /\d(ms|s)\b(?![^;]*\))/, 'длительности — только токены');
  assert.doesNotMatch(css, /font(-size)?:\s*\d/, 'размеры шрифта — только токены');
  assert.doesNotMatch(css, /font-size:/, 'размер шрифта задаётся целиком: font: var(--core-human-N | --core-machine-N)');
  assert.doesNotMatch(css, /var\(--(?!core-|_|v\b|w\b)/, 'только токены --core-* и свои параметры компонентов');
  assert.doesNotMatch(css, /--p-/, 'старых токенов --p-* нет');
  assert.doesNotMatch(css, /Unbounded/i);
});

test('шаг 7: core-admin.css — каждый токен существует, движение только на токенах', () => {
  const css = noComments(read('public/core/core-admin.css'));
  const known = new Set((read('public/core/core-tokens.css') + read('public/core/core-tools.css')).match(/--core-[a-z0-9-]+(?=:)/g));
  known.add('--core-table-max'); // параметр обёртки таблицы из core-tools.css
  for (const t of new Set(css.match(/var\(--core-[a-z0-9-]+/g).map((x) => x.slice(4)))) assert.ok(known.has(t), 'токен ' + t + ' есть в core-tokens.css или core-tools.css');
  for (const m of css.match(/(transition|animation):[^;}]+/g)) {
    assert.match(m, /var\(--core-(dur-[1-4]|ambient)\)/, 'длительность — токен: ' + m);
    if (/infinite/.test(m)) assert.match(m, /var\(--core-ambient\)/, 'зацикленная анимация — только на токене дыхания (стоит при «уменьшить движение»): ' + m);
  }
  // зацикленное — только «работает»: кнопка в работе, заглушка загрузки, пульсирующая точка
  const loops = css.match(/[^{}]+\{[^{}]*infinite[^{}]*\}/g).map((r) => r.split('{')[0].trim());
  assert.deepEqual(loops.sort(), ['.btn.loading::after', '.dot.pulse', '.sk']);
  for (const [name] of css.matchAll(/@keyframes ([a-z-]+)/g)) assert.equal(name, '@keyframes adm-born');
  for (const [, name] of css.matchAll(/animation:([a-z-]+)/g)) assert.ok(['core-fade', 'core-state-wait', 'adm-born'].includes(name), 'анимация ' + name);
  assert.match(read('public/core/core-components.css'), /@keyframes core-fade\{/);
  assert.match(read('public/core/core-tools.css'), /@keyframes core-state-wait\{/);
});

test('шаг 7: core-admin.css — одна раскалённая кнопка на экран и окно; «включено» светлое; опасное без сплошной заливки', () => {
  const css = noComments(read('public/core/core-admin.css'));
  const heat = css.match(/[^{}]+\{[^{}]*var\(--core-heat-[34]\)[^{}]*\}/g).map((r) => r.split('{')[0].trim());
  // янтарь: главная кнопка шапки раздела, окна и входа; ряды графиков берут --core-chart-*
  assert.deepEqual(heat, ['#vact .btn.pri,.modal>.btns .btn.pri,.lcard .btn.pri']);
  assert.match(css, /\.btn\.pri\{background:var\(--core-fill-3\)/, 'главная кнопка внутри раздела — нейтральная');
  for (const sel of ['.nav a.it.on', '.seg button.on', '.chip.on', '.cmdk-list .o.on', '.imp-row.on']) {
    const rule = css.match(new RegExp(sel.replace(/[.\s]/g, (c) => (c === '.' ? '\\.' : '\\s')) + '\\{([^}]*)\\}'));
    assert.ok(rule, 'правило ' + sel); assert.match(rule[1], /var\(--core-fill-[23]\)/, sel + ': «включено» — светлая заливка'); assert.doesNotMatch(rule[1], /heat|warn/);
  }
  assert.match(css, /\.switch input:checked\+i\{background:color-mix\(in srgb,var\(--core-on\) 24%,transparent\);box-shadow:inset 0 0 0 1px var\(--core-on\)\}/);
  for (const rule of css.match(/\.btn\.danger[^{]*\{[^}]*\}/g)) assert.doesNotMatch(rule, /background:var\(--core-bad\)[;}]/, 'опасная кнопка без сплошной красной заливки: ' + rule);
  assert.match(css, /\.btn\.danger\{background:var\(--core-bad-soft\);box-shadow:inset 0 0 0 1px color-mix\(in srgb,var\(--core-bad\) 34%,transparent\);color:var\(--core-bad\)/);
  // состояние читается без цвета: форма точки, стрелка сортировки, высота столбика, знак у «было/стало»
  assert.match(css, /\.dot\.warn\{[^}]*clip-path:polygon/); assert.match(css, /\.dot\.bad\{[^}]*transform:rotate\(45deg\)/);
  assert.match(css, /th\.sort\.asc::after\{content:"↑"/); assert.match(css, /th\.sort\.desc::after\{content:"↓"/);
  assert.match(css, /\.tl i\.ok\{height:100%/); assert.match(css, /\.tl i\.bad\{height:45%/);
  assert.match(css, /\.diff del::before\{content:"− "\}\.diff ins::before\{content:"\+ "\}/);
});

test('шаг 7: core-admin.css — телефон и сенсорный экран: цели 44 px, текст полей 16 px', () => {
  const css = noComments(read('public/core/core-admin.css'));
  const touch = css.slice(css.indexOf('@media (pointer:coarse),(max-width:720px){'));
  assert.ok(touch.length > 100, 'есть блок для сенсорных и узких экранов');
  assert.match(touch, /\.btn,\.btn\.sm,\.chip,\.tabs button,\.nav a\.it,\.menu button,\.menu a,[^{]*\{min-height:var\(--core-hit\)\}/);
  assert.match(touch, /\.ib,\.ib\.sm\{width:var\(--core-hit\);height:var\(--core-hit\)\}/);
  assert.match(touch, /\.inp,\.inp\.sm,\.field input[^{]*\{height:var\(--core-hit\);min-height:var\(--core-hit\);font:var\(--core-human-3\)\}/);
  assert.match(css, /@media \(max-width:900px\)\{[\s\S]*?\.nav\{--_fill:var\(--core-solid-far\);position:fixed/, 'на телефоне меню выезжает поверх раздела и непрозрачно');
  assert.match(css, /\.ib\.burger\{display:grid\}/);
});

test('шаг 7: panel.html — стек Core, сцена, без старых стилей', () => {
  const html = panel();
  assert.match(html, /<html lang="ru" class="core">/);
  assert.match(html, /<body>\n<div class="core-scene" aria-hidden="true"><\/div>/, 'контейнер сцены — первый в body');
  const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((m) => m[1]);
  assert.deepEqual(links, ['/core/core-tokens.css?v=2', '/core/core-base.css?v=1', '/core/core-components.css?v=2', '/core/core-scene.css?v=2', '/core/core-tools.css?v=1', '/core/core-admin.css?v=1', '/core/core-logos.css?v=2026122032']);
  assert.doesNotMatch(html, /\/tokens\.css/); assert.doesNotMatch(html, /\/admin\/admin\.css/); assert.doesNotMatch(html, /v-notices\.css/);
  assert.doesNotMatch(html, /fonts\.googleapis|fonts\.gstatic/, 'ничего с чужих доменов');
  // тема до первой отрисовки — как раньше, из настроек панели
  assert.match(html, /localStorage\.getItem\('premier-admin:prefs'\)[^<]*setAttribute\('data-theme',t\)/);
  assert.match(html, /<meta name="theme-color" content="#F1ECE3" media="\(prefers-color-scheme: light\)"><meta name="theme-color" content="#0B0A08" media="\(prefers-color-scheme: dark\)">/);
  // CoreUI нужен модулям в момент нажатия, поэтому грузится раньше них; сцена — после load, из core-admin.js
  const scripts = [...html.matchAll(/<script (?:defer )?src="([^"]+)"><\/script>/g)].map((m) => m[1]);
  assert.equal(scripts[0], '/core/core-ui.js?v=2'); assert.equal(scripts[scripts.length - 1], '/core/core-admin.js?v=1');
  assert.doesNotMatch(html, /core-scene\.js/, 'сцену подключает core-admin.js в свободное время');
  const glue = read('public/core/core-admin.js');
  assert.match(glue, /s\.src = '\/core\/core-scene\.js\?v=4'/); assert.match(glue, /requestIdleCallback/); assert.match(glue, /Core\.pose\(\{[^}]*gain: 0\.8 \}\)/); assert.match(glue, /gain: 0\.7 \}\)/);
  assert.doesNotMatch(glue, /Core\.(move|go|play|spin)/, 'Ядро стоит на месте');
  // старые файлы не удалены: их просто никто не подключает
  for (const f of ['public/admin/admin.css', 'public/tokens.css']) assert.ok(fs.existsSync(path.join(root, f)), f + ' остаётся в дереве до шага 8');
});

test('шаг 7: panel.html — поверхности по роли и идентификаторы, на которые опирается оболочка', () => {
  const html = panel();
  assert.match(html, /<nav class="nav core-glass core-glass--far core-glass--work" id="nav" data-core-at="left"/, 'меню — дальнее рабочее стекло');
  assert.match(html, /<header class="top core-glass core-glass--far core-glass--work" data-core-at="top">/, 'шапка — дальнее рабочее стекло');
  assert.match(html, /<aside class="drawer core-glass" id="drawer" data-core-at="right"/, 'карточка справа — среднее стекло');
  assert.match(html, /<form class="lcard core-glass" id="loginF"/, 'окно входа — среднее стекло');
  for (const id of ['login', 'loginF', 'step1', 'step2', 'lg', 'pw', 'remember', 'code', 'lmsg', 'lbtn', 'back', 'app', 'nav', 'navList', 'meBtn', 'overlay', 'burger', 'miniT', 'vtitle', 'vsub', 'pills', 'vact', 'searchBtn', 'refreshBtn', 'viewRoot', 'scrim', 'drawer', 'toasts'])
    assert.equal(html.split(`id="${id}"`).length - 1, 1, 'id="' + id + '" есть и один');
  // всё, к чему оболочка обращается через $('…') при загрузке, есть в разметке
  const shell = read('public/admin/shell.js');
  const dyn = new Set(['cmdk', 'menu', 'view']); // создаются скриптами
  for (const [, id] of shell.matchAll(/\$\('([A-Za-z0-9_-]+)'\)/g)) if (!dyn.has(id)) assert.ok(html.includes(`id="${id}"`), 'shell.js ждёт #' + id);
  assert.match(html, /<h1>Вход в панель<\/h1>/); assert.match(html, /<button class="btn pri block" id="lbtn">Войти<\/button>/);
  assert.equal(html.split('<symbol ').length - 1, 58, 'набор значков не тронут');
});

test('шаг 7: в панели нет подсказок title и системных окон браузера', () => {
  const files = ['public/panel.html', ...modules().map((n) => 'public/admin/' + n)];
  for (const f of files) {
    const src = read(f);
    assert.doesNotMatch(src, /\stitle="/, f + ': подсказка — data-core-tip, а не title');
    assert.doesNotMatch(src.replace(/document\.title\s*=/g, ''), /\.title\s*=[^=]/, f + ': подсказку из скрипта задаёт dataset.coreTip');
    if (f.endsWith('.js')) {
      const hit = code(src).match(/(^|[^.\w$])(confirm|prompt|alert)\s*\(/);
      assert.equal(hit, null, f + ': системное окно ' + (hit ? hit[0] : ''));
    }
  }
  assert.doesNotMatch(panel(), /\b(confirm|prompt|alert)\s*\(/);
  // подсказка на неинтерактивном элементе достижима с клавиатуры
  for (const n of modules()) {
    const src = read('public/admin/' + n);
    for (const m of src.matchAll(/<(span|b|i|small|div)\b((?:(?!<[a-z/])[\s\S]){0,400}?) data-core-tip="/g)) assert.match(m[2], /tabindex=|\$\{b\.n && b\.f/, n + ': <' + m[1] + ' data-core-tip> без tabindex: ' + m[0].slice(0, 80));
  }
  assert.ok(modules().map((n) => read('public/admin/' + n)).join('').split('data-core-tip="').length - 1 >= 48, 'подсказки перенесены, а не удалены');
  const shell = read('public/admin/shell.js');
  assert.match(shell, /\$\('miniT'\)\.dataset\.coreTip = t; \$\('miniT'\)\.setAttribute\('aria-label', t\)/);
  assert.match(panel(), /id="miniT" data-core-tip="Свернуть меню" aria-label="Свернуть меню"/); assert.match(panel(), /id="refreshBtn" data-core-tip="Обновить раздел" aria-label="Обновить"/);
});

test('шаг 7: рассылка и срок команды спрашивают через капсулу Core, тексты прежние', () => {
  const push = read('public/admin/v-push.js');
  assert.match(push, /if \(send\) send\.onclick = \(\) => busy\(send, async \(\) => \{/);
  assert.ok(push.includes('if (!(await CoreUI.confirm({ text: `Отправить уведомление «${title}» (${who})? Отменить рассылку потом нельзя.` }))) return;'));
  const teams = read('public/admin/v-teams.js');
  assert.match(teams, /b\.onclick = async \(\) => \{\n\s*const v = await CoreUI\.prompt\(/);
  assert.ok(teams.includes("const v = await CoreUI.prompt({ text: `На сколько дней изменить срок команды «${b.dataset.tmname}»? Например, 7 — продлить, −3 — сократить.`, value: '7' });"));
  assert.match(teams, /if \(v == null \|\| !v\.trim\(\)\) return;/, 'отмена (null) и пустой ответ ничего не меняют');
});

test('шаг 7: модули панели — стекло по роли, таблицы и уведомления Core, без старых токенов', () => {
  const ui = read('public/admin/ui.js');
  assert.match(ui, /<form class="modal core-glass\$\{wide \? ' wide' : ''\}" role="dialog" aria-modal="true"/, 'окно — среднее стекло');
  assert.match(ui, /m\.className = 'menu core-glass core-glass--near'/, 'меню — ближнее стекло');
  assert.match(ui, /CoreUI\.toast\(\{ text, tone: type === 'ok' \? 'ok' : type === 'err' \? 'bad' : ''/, 'уведомления — CoreUI.toast');
  assert.match(ui, /<div class="tw core-table-wrap core-table-wrap--work"><table class="core-table core-table--dense core-table--sticky">/);
  assert.match(ui, /data-sort="\$\{c\.sort\}" tabindex="0" aria-sort=/, 'сортировка доступна с клавиатуры');
  assert.match(ui, /root\.onkeydown = /); assert.match(ui, /if \(prev && prev\.focus\) prev\.focus\(\)/, 'окно возвращает фокус');
  assert.match(ui, /if \(e\.key === 'Escape'\) \{ e\.stopPropagation\(\); e\.preventDefault\(\); close\(null\); \}/, 'Esc закрывает окно');
  assert.match(read('public/admin/shell.js'), /<div class="cmdk-box core-glass" role="dialog"/);
  let cards = 0;
  for (const n of modules()) {
    const src = read('public/admin/' + n);
    assert.doesNotMatch(src, /var\(--(?!core-)/, n + ': в строчных стилях только токены Core');
    assert.doesNotMatch(src.replace('fill="#000"', ''), /#[0-9a-f]{6}\b/i, n + ': нет литеральных цветов (кроме чёрных модулей QR-кода)');
    assert.doesNotMatch(src, /font-size:\s*\d/, n + ': размер шрифта — токен');
    assert.doesNotMatch(src, /<table>/, n + ': таблица с классами core-table');
    for (const m of src.matchAll(/class="card[ "$][^"]*/g)) { cards++; assert.ok(/core-plate/.test(m[0]) || /core-glass core-glass--far core-glass--(work|flat)/.test(m[0]) && /core-pane/.test(m[0]), n + ': панель без материала: ' + m[0]); }
    for (const m of src.matchAll(/class="card [^"]*\btight\b[^"]*/g)) assert.match(m[0], /core-glass--flat|core-plate/, n + ': под таблицей нет размытия: ' + m[0]);
    for (const m of src.matchAll(/class="(kpi|model|plan)[ "$][^"]*/g)) assert.match(m[0], /core-glass core-glass--far core-glass--work/, n + ': ' + m[0]);
    for (const m of src.matchAll(/<select[^>]{0,40}/g)) assert.match(m[0], /class="core-input/, n + ': список — select.core-input: ' + m[0]);
  }
  assert.ok(cards >= 80, 'панели размечены во всех модулях (' + cards + ')');
  assert.doesNotMatch(read('public/admin/v-blog.js'), /createElement\('style'\)/, 'блог не встраивает свои стили — они в core-admin.css');
  assert.match(noComments(read('public/core/core-admin.css')), /\.bl-ed\{grid-template-columns/);
});

test('шаг 7: версии модулей панели подняты, все файлы на месте', () => {
  const html = panel();
  const want = { 'limits.js': 1, 'shell.js': 7, 'ui.js': 2, 'v-api.js': 3, 'v-blog.js': 2, 'v-content.js': 2, 'v-dashboard.js': 3, 'v-funnel.js': 2, 'v-legacy.js': 14, 'v-models.js': 2, 'v-payments.js': 3, 'v-promos.js': 2, 'v-push.js': 2, 'v-referrals.js': 2, 'v-reviews.js': 2, 'v-system.js': 2, 'v-team.js': 2, 'v-teams.js': 2, 'v-users.js': 4 };
  for (const [f, v] of Object.entries(want)) {
    const m = html.match(new RegExp('<script src="/admin/' + f.replace('.', '\\.') + '\\?v=(\\d+)"></script>'));
    assert.ok(m, f + ' подключён'); assert.ok(+m[1] >= v, f + ': версия не ниже ' + v + ' (сейчас ' + m[1] + ')');
  }
  assert.match(html, /<script src="\/admin\/core\.js\?v=1"><\/script>/, 'core.js не менялся');
  for (const [, src] of html.matchAll(/(?:src|href)="(\/(?:admin|core|vendor)\/[^"?]+)/g)) assert.ok(fs.existsSync(path.join(root, 'public', src)), src + ' существует');
  const loaded = [...html.matchAll(/src="\/admin\/([a-z-]+\.js)/g)].map((m) => m[1]);
  assert.equal(new Set(loaded).size, loaded.length, 'модуль подключён один раз');
  assert.equal(loaded[loaded.length - 1], 'shell.js', 'оболочка — после разделов');
});
