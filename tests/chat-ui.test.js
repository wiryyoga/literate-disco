'use strict';
// Оформление чата: подключение файлов на RU и EN, синтаксис скрипта, наружу не уходят ключи моделей. node --test tests/chat-ui.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

// Редизайн, шаг 3: страница чата больше не подключает chat-ui.css напрямую. Его правила для ещё не переделанных частей
// (меню моделей, блоки кода) приходят в файле-мосте /css/chat-legacy.css, который собирает scripts/build-chat-legacy.py;
// остальное (подсказки, ошибки, поле ввода) теперь рисует /core/core-chat.css. Смысл проверки прежний: оформление
// из этого модуля доходит до RU и EN страницы, а 20-chat-ui.js подключён после 19-limits.js.
// Редизайн, шаг 4: блоки кода переведены на Core, их правила (.cu-n, .cu-long, .cu-more) теперь в core-work.css.
test('chat.html и en/chat.html получают оформление chat-ui (мост chat-legacy.css + core-chat.css + core-work.css) и 20-chat-ui.js после 19-limits.js', () => {
  assert.match(read('scripts/build-chat-legacy.py'), /'chat-ui\.css'/, 'chat-ui.css — среди источников моста');
  // редизайн, шаг 5: меню моделей переведено на Core — его части рисует core-dialogs.css, мост chat-legacy.css странице больше не нужен
  const dialogs = read('public/core/core-dialogs.css'), core = read('public/core/core-chat.css'), work = read('public/core/core-work.css');
  for (const s of ['.cu-dot', '.cu-badges', '.cu-scrim']) assert.ok(dialogs.includes(s), 'core-dialogs.css рисует ' + s);
  for (const s of ['.cu-n', '.cu-long', '.cu-more']) assert.ok(work.includes(s), 'core-work.css рисует ' + s);
  for (const s of ['.cu-cats', '.cu-acts', '.errbox']) assert.ok(core.includes(s), 'core-chat.css рисует ' + s);
  for (const p of ['public/chat.html', 'public/en/chat.html']) {
    const html = read(p);
    assert.match(html, /href="\/core\/core-dialogs\.css\?v=\d+"/, p);
    assert.doesNotMatch(html, /chat-legacy\.css/, p);
    assert.match(html, /href="\/core\/core-chat\.css\?v=\d+"/, p);
    assert.match(html, /href="\/core\/core-work\.css\?v=\d+"/, p);
    const a = html.indexOf('/js/19-limits.js'), b = html.indexOf('/js/20-chat-ui.js');
    assert.ok(a > 0 && b > a, p + ': 20-chat-ui.js подключается после 19-limits.js');
  }
});

test('20-chat-ui.js и 19-limits.js без синтаксических ошибок, стили — только переменные темы', () => {
  for (const p of ['public/js/20-chat-ui.js', 'public/js/19-limits.js']) assert.doesNotThrow(() => new vm.Script(read(p), { filename: p }));
  const css = read('public/chat-ui.css');
  assert.doesNotMatch(css.replace(/color:#fff/g, ''), /#[0-9a-f]{3,6}\b/i, 'цвета — через --p-*, чтобы работала тёмная тема');
});

test('список моделей для браузера не отдаёт ключи, адреса провайдеров и вес модели, но отдаёт «видит фото» и признак Ultra', () => {
  const line = read('server.js').split('\n').find((l) => /const publicModel = /.test(l));
  assert.ok(line, 'publicModel найден');
  assert.doesNotMatch(line, /apiKey|baseUrl|nativeUrl/);
  assert.doesNotMatch(line, /\bweight\b|credits|modelTier/, 'вес модели и кредиты наружу не уходят: лимит виден только в процентах');
  assert.match(line, /vision/); assert.match(line, /ultra/);
});

/* ---------- лимиты в процентах: сервер отдаёт quota / reserve / resets, чисел сообщений и Ultra-кредитов в интерфейсе нет ---------- */
const SHELL = ['public/chat.html', 'public/en/chat.html'];
const CLIENT = ['public/js', 'public/en/js'].flatMap((d) => fs.readdirSync(path.join(root, d)).filter((f) => f.endsWith('.js')).map((f) => d + '/' + f));

test('клиент не читает удалённые поля: числа сообщений, вес моделей, пакеты и Ultra-кредиты', () => {
  for (const f of [...CLIENT, ...SHELL]) {
    const src = read(f);
    assert.doesNotMatch(src, /limits\.m\b|used\.m\b|resetMsgs|\.packs\b|\.weight\b|\.credits\b|openUltra|closeUltra/, f);
    assert.doesNotMatch(src, /BILL\.ultra\.(?!on\b)|code === 'credits'|\b(p|pro|plan)\.msgs\b|bonus\.n\b/, f);
  }
  // строка и проверка перед отправкой опираются на quota: модель в quota.blocked — подсказка, quota.out — «лимит исчерпан»
  for (const [f, heavy, out] of [['public/js/05-chat.js', 'Оставшегося лимита не хватает для этой модели. Выберите модель полегче или дождитесь обновления лимита.', 'Дневной лимит исчерпан. Он обновится в полночь по Москве.'],
    ['public/en/js/05-chat.js', 'Not enough of your limit left for this model. Pick a lighter model or wait for the limit to reset.', 'Daily limit reached. It resets at midnight Moscow time.']]) {
    const src = read(f);
    assert.ok(src.includes(heavy) && src.includes(out), f + ': тексты из словаря');
    assert.match(src, /if \(q && cm && \(q\.out \|\| q\.blocked\.includes\(cm\.id\)\)\) \{\s*if \(!q\.out\) \{ limitHeavy\(\); return; \}/, f + ': остаток есть, но модели его не хватает — подсказка, а не окно');
    assert.match(src, /if \(j\.code === 'limit' && j\.heavy\) \{ limitHeavy\(\); loadBill\(\); \}/, f + ': отказ сервера с heavy — та же подсказка');
  }
});

test('21-ultra.js и ultra.css удалены и нигде не подключены; у моделей нет меток цены', () => {
  for (const f of ['public/js/21-ultra.js', 'public/ultra.css']) assert.ok(!fs.existsSync(path.join(root, f)), f + ' удалён');
  for (const p of SHELL) assert.doesNotMatch(read(p), /21-ultra|ultra\.css|ulWin|data-ul=/, p);
  assert.doesNotMatch(read('scripts/build-chat-legacy.py'), /ultra\.css|\.ulw|\.ul-/, 'мост больше не собирается из ultra.css');
  for (const f of ['public/core/core-chat.css', 'public/core/core-dialogs.css', 'public/css/chat-legacy.css']) assert.doesNotMatch(read(f), /\.ulw|\.ul-(chip|hint|tag|lm)|#ulWin/, f + ': стилей окна кредитов и бейджа нет');
  for (const f of CLIENT) assert.doesNotMatch(read(f), /data-ul=|ul-chip|ul-hint|ul-tag|ulw-|[?&]ultra=1/, f);
  const ui = read('public/js/20-chat-ui.js');
  assert.doesNotMatch(ui, /costTip|cu-tag cost|'×' \+/, 'в меню моделей нет «×N» и подсказки о цене запроса');
  assert.doesNotMatch(ui, /modelTierBadge|data-model-tier/, 'меток класса в меню нет');
  for (const f of ['public/js/04-render.js', 'public/en/js/04-render.js']) assert.doesNotMatch(read(f), /1 запрос =|1 request =/, f + ': под названием модели нет цены запроса');
});

// 15-growth.js и 19-limits.js целиком в песочнице: страница — заглушки, BILL — как его отдаёт сервер
function limitsPage(lang, bill) {
  const els = {};
  const el = (id) => (els[id] ||= { id, hidden: true, innerHTML: '', textContent: '', className: '', dataset: {}, style: {}, classList: { add() {}, remove() {}, contains: () => false }, querySelector: () => null, querySelectorAll: () => [] });
  const ctx = {
    document: { documentElement: { lang }, addEventListener() {} }, $: el, esc: (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])),
    BILL: bill, CFG: { growth: {} }, ME: { id: 'guest' }, PL: {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    setInterval() {}, clearInterval() {}, setTimeout() {}, location: { origin: 'https://premier.test' }, navigator: {}, plans: [],
    toast() {}, loadBill: async () => {}, dlgW() {}, payMethod: () => 'card', memApi: async () => ({ payments: [] }),
  };
  ctx.openPlans = (reason) => ctx.plans.push(reason);
  vm.createContext(ctx);
  vm.runInContext(read('public/js/model-status.js') + '\n' + read('public/js/15-growth.js') + '\n' + read('public/js/19-limits.js'), ctx, { filename: 'limits' });
  return { ctx, els, html: (id) => (els[id] ? els[id].innerHTML : '') };
}
const QUOTA = { unlimited: false, pct: 37, left: 63, state: 'ok', blocked: [], out: false, bonus: false };
const bill = (over = {}) => ({
  plan: { id: 'pro', name: 'Pro', tier: 1, until: null }, used: { c: 0, s: 0, i: 0 }, limits: { c: 50, s: 10, i: 5 }, unlimited: false, quota: QUOTA,
  reserve: { has: false, pct: 0, until: null, list: [], offers: [], days: 30 }, resets: { n: 0, price: 200, pct: 100, packs: [], qtyMax: 10 },
  resetPrice: 200, autoReset: true, resetsAt: Date.UTC(2030, 0, 1, 21), warnPct: 20, pay: true, methods: { card: true }, ultra: { on: true },
  plans: [{ id: 'free', name: 'Free', price: 0, tier: 0, base: true, mult: null, unlimited: false }, { id: 'pro', name: 'Pro', price: 499, tier: 1, base: false, mult: 15, unlimited: false }], ...over,
});
const NO_UNITS = /сообщен|message|кредит|credit/i;

test('без классов: нулевая цена и доступность модели определяются раздельно', () => {
  for (const lang of ['ru', 'en']) {
    const { ctx } = limitsPage(lang, bill());
    ctx.locked = m => m.locked;
    ctx.MODELS = [{modelTier:'free',free:false}, {free:true,locked:true}, {id:'open',free:true}];
    assert.equal(ctx.modelTierBadge, undefined);
    assert.equal(ctx.availableFreeModel()?.id,'open');
    ctx.MODELS.pop(); assert.equal(ctx.availableFreeModel(),undefined);
  }
});

test('100%: на обоих тарифах предлагаем Free без авто-выбора, сохраняем черновик и учитываем блокировки', () => {
  for (const lang of ['ru', 'en']) for (const tier of [0, 1]) {
    const quota = { ...QUOTA, pct: 100, left: 0, state: 'full' };
    const { ctx, html } = limitsPage(lang, bill({ plan: { id: tier ? 'pro' : 'free', tier }, quota }));
    const path = lang === 'en' ? 'public/en/js/' : 'public/js/';
    let focused, committed = false;
    Object.assign(ctx, {
      MODELS: [{ id: 'paid', free:false }, { id: 'locked', free:true, locked: true }, { id: 'open', free:true }],
      S: { model: 'paid', projects: [] }, cur: () => null, curModel: () => ctx.MODELS.find(m => m.id === ctx.S.model),
      locked: m => m.locked, tierName: () => 'Max', busyMap: new Map(), PEND: [], window: { addEventListener() {} }, CSS: { escape: String }, queueMicrotask: fn => fn(),
      composerDrafts: { sync: () => false, commitEdit: () => { committed = true; return false; } },
    });
    ctx.document.createElement=()=>({dataset:{},setAttribute(){}});
    ctx.$('mcore').replaceChildren=function(x){this.firstElementChild=x;};
    vm.runInContext(read('public/core/model-logos.js'),ctx);
    vm.runInContext(read(path + '04-render.js') + '\n' + read(path + '05-chat.js'), ctx);
    ctx.$('menu').querySelector = selector => ({ focus: () => { focused = selector; }, scrollIntoView() {} });
    ctx.$('q').value = 'draft';
    ctx.renderTop();
    assert.doesNotMatch(html('gwBar'), /data-gw="free"|gw-out|gw-warn/, '100% сами по себе не запрещают отправку');
    quota.blocked = ['paid'];
    ctx.growthLimit();
    assert.match(html('gwBar'), lang === 'en' ? /data-gw="free">No quota used/ : /data-gw="free">Без списаний/);
    assert.match(html('gwBar'), /aria-valuenow="100"/);
    ctx.send('draft');
    assert.equal(focused, '.opt[data-m="open"]');
    assert.equal(ctx.S.model, 'paid'); assert.equal(ctx.$('q').value, 'draft'); assert.equal(committed, false);
    ctx.S.model = 'open'; ctx.renderTop();
    assert.doesNotMatch(html('mtier'), /data-model-tier|\bFree\b/);
    assert.doesNotMatch(html('gwBar'), /data-gw="free"|gw-out|gw-warn/);
    ctx.send('draft'); assert.equal(committed, true, 'Free прошла проверку лимита');
    ctx.S.model = 'paid'; ctx.MODELS.pop(); ctx.renderTop();
    assert.doesNotMatch(html('gwBar'), /data-gw="free"/); assert.equal(ctx.openFreeModels(), false);
  }
});

test('строка над полем ввода, платный тариф: полоса, «Использовано N%», время обновления и «Лимиты» — из quota, без чисел', () => {
  for (const [lang, used, at, btn] of [['ru', 'Использовано 37%', 'обновится в 00:00 МСК', 'Лимиты'], ['en', '37% used', 'resets at 00:00 Moscow time', 'Limits']]) {
    const p = limitsPage(lang, bill()); p.ctx.growthLimit();
    const h = p.html('gwBar');
    assert.match(h, /^<div class="gw-left"><span class="gw-meter" role="meter" aria-label="[^"]+" aria-valuemin="0" aria-valuemax="100" aria-valuenow="37"><i style="width:37%"><\/i><\/span><span class="gw-txt"/, lang);
    assert.ok(h.includes('<b>' + used + '</b> · ' + at) && h.includes('data-lm="open">' + btn + '<'), lang + ': ' + h);
    assert.equal(p.els.gwBar.hidden, false);
    assert.doesNotMatch(h, NO_UNITS, lang); assert.doesNotMatch(h, /core-ring/, lang + ': дневной лимит — полосой, не кольцом');
  }
  // цвет — по quota.state: обычный, жёлтый с 80 %, красный на 100 %
  const line = (over) => { const p = limitsPage('ru', bill(over)); p.ctx.growthLimit(); return p.html('gwBar'); };
  assert.match(line({ quota: { ...QUOTA, pct: 85, left: 15, state: 'warn' } }), /^<div class="gw-left low"><span class="gw-meter low"[^>]*aria-valuenow="85"/);
  const out = line({ quota: { ...QUOTA, pct: 100, left: 0, state: 'full', out: true } });
  assert.match(out, /^<div class="gw-left out"><span class="gw-meter out"[^>]*aria-valuenow="100"><i style="width:100%">/); assert.match(out, /data-lm="open">Докупить</);
  // лимит исчерпан, но есть запас: полоса красная, строка не «исчерпана» — отправлять можно
  assert.match(line({ quota: { ...QUOTA, pct: 100, left: 0, state: 'full' }, reserve: { has: true, pct: 64, until: null, list: [{ pct: 64, until: null }], offers: [], days: 30 } }), /^<div class="gw-left low"><span class="gw-meter out"/);
  // запас и сбросы — коротко: проценты и число сбросов
  assert.match(line({ reserve: { has: true, pct: 64, until: null, list: [{ pct: 64, until: null }], offers: [], days: 30 }, resets: { n: 1, pct: 100 } }), /<b>Использовано 37%<\/b> · запас 64% · 1 сброс · обновится в 00:00 МСК/);
  // тариф без лимита: полосы нет; без запаса и сбросов строки нет вовсе
  const un = { unlimited: true, quota: { ...QUOTA, unlimited: true, pct: 0, left: 100 } };
  assert.equal(line(un), '');
  const rs = line({ ...un, resets: { n: 2, pct: 100 } });
  assert.doesNotMatch(rs, /gw-meter|%/); assert.match(rs, /<span class="gw-txt"[^>]*>2 сброса<\/span><button type="button" data-lm="open">Лимиты</);
});

test('строка над полем ввода, Free: процент и полоса из quota; предупреждение — по warnPct, «лимит исчерпан» — по quota.out', () => {
  const free = (q, lang = 'ru') => { const p = limitsPage(lang, bill({ plan: { id: 'free', name: 'Free', tier: 0, until: null }, quota: { ...QUOTA, pct: 10, left: 90, ...q } })); p.ctx.growthLimit(); return p.html('gwBar'); };
  const calm = free({});
  assert.match(calm, /^<div class="gw-left"><span class="gw-meter" role="meter"[^>]*aria-valuenow="10"><i style="width:10%"><\/i><\/span><span class="gw-txt"[^>]*><b>Использовано 10%<\/b> · обновится в 00:00 МСК/);
  assert.match(calm, /data-gw="plans">Тарифы</);
  const warn = free({ pct: 85, left: 15, state: 'warn' });
  assert.match(warn, /^<div class="gw-warn" role="status">/); assert.match(warn, /<div class="gw-left low"><span class="gw-meter low"/);
  const out = free({ pct: 100, left: 0, state: 'full', out: true });
  assert.match(out, /^<div class="gw-out" role="status"><span>Дневной лимит исчерпан<small>Обновится через /); assert.match(out, /<div class="gw-left out"><span class="gw-meter out"/);
  // дневной лимит исчерпан, но есть бонус за приглашение: отправлять можно — плашки «исчерпан» нет
  const bonus = free({ pct: 100, left: 0, state: 'full', bonus: true });
  assert.doesNotMatch(bonus, /gw-out/); assert.match(bonus, /gw-meter out/);
  // сам бонус (ref.bonus: { pct, until }) — рядом с процентом, тоже в процентах дневного лимита
  const withBonus = limitsPage('ru', bill({ plan: { id: 'free', name: 'Free', tier: 0, until: null }, quota: { ...QUOTA, pct: 100, left: 0, state: 'full', bonus: true }, ref: { on: true, bonus: { pct: 12, until: Date.UTC(2030, 11, 9) } } }));
  withBonus.ctx.growthLimit();
  assert.match(withBonus.html('gwBar'), /<b>Использовано 100%<\/b> · бонус \+12% · обновится в 00:00 МСК/);
  const en = free({ pct: 100, left: 0, state: 'full', out: true }, 'en');
  assert.match(en, /Daily limit reached<small>Resets in /); assert.match(en, /<b>100% used<\/b> · resets at 00:00 Moscow time/);
  for (const h of [calm, warn, out, bonus, en, free({}, 'en')]) assert.doesNotMatch(h, NO_UNITS);
});

test('экран «дневной лимит исчерпан» (Free): время до обновления и тариф Pro без чисел сообщений', () => {
  for (const [lang, title, text] of [['ru', 'Дневной лимит исчерпан', /Дневной лимит обновляется в 00:00 по Москве(?: \(у вас [^)]+\))?\. На Pro — лимит ×15 и все модели\./], ['en', 'Daily limit reached', /The daily limit resets at 00:00 Moscow time(?: \([^)]+ your time\))?\. Pro gives you a ×15 limit and all models\./]]) {
    const p = limitsPage(lang, bill({ plan: { id: 'free', name: 'Free', tier: 0, until: null }, quota: { ...QUOTA, pct: 100, left: 0, state: 'full', out: true } }));
    p.ctx.growthOut({ resetsAt: Date.now() + 5 * 3600e3 });
    assert.equal(p.els.dtitle.textContent, title);
    const h = p.html('dbody');
    assert.match(h, /<div class="gw-end"><span class="core-ring core-ring--lg" role="meter"[^>]*aria-valuemax="100" aria-valuenow="0"/, 'погасшее кольцо Core');
    assert.match(h, text); assert.doesNotMatch(h, NO_UNITS, lang);
    assert.deepEqual(p.ctx.plans, [], 'Free видит экран с часами, а не окно тарифов');
  }
  // на платном тарифе исчерпанный лимит ведёт в «Лимиты и покупки» (запас, сброс), причина — сверху
  const paid = limitsPage('ru', bill({ quota: { ...QUOTA, pct: 100, left: 0, state: 'full', out: true } }));
  paid.ctx.growthOut({ error: 'Дневной лимит исчерпан. Он обновится в полночь по Москве.' });
  assert.equal(paid.els.dtitle.textContent, 'Лимиты и покупки');
  assert.match(paid.html('dbody'), /^<div class="msgline err">Дневной лимит исчерпан\. Он обновится в полночь по Москве\.<\/div>/);
});

test('окно «Лимиты и покупки»: дневной лимит, запас и сбросы — из quota / reserve / resets; запас покупается по ключу предложения', async () => {
  const until = Date.UTC(2030, 11, 29, 12);
  const full = bill({ reserve: { has: true, pct: 64, until, list: [{ pct: 80, until }, { pct: 40, until: null }], offers: [{ id: 'k3', x: 3, price: 190 }, { id: 'k33', x: 3.3, price: 210 }, { id: 'nil', x: null, price: 990 }], days: 30 },
    resets: { n: 2, price: 200, pct: 50, packs: [], qtyMax: 10 } });
  const p = limitsPage('ru', full); p.ctx.openLimits();
  const h = p.html('dbody');
  assert.equal(p.els.dtitle.textContent, 'Лимиты и покупки');
  assert.match(h, /<span>Дневной лимит<\/span><b>Использовано 37%<\/b><\/div><span class="lm-meter" role="meter"[^>]*aria-valuenow="37"><i style="width:37%"><\/i><\/span><p class="lm-note">Обновится в 00:00 по Москве(?: \(у вас [^)]+\))? — через [^<]+\.<\/p>/, 'процент справа, полоса, время обновления');
  assert.match(h, /<h4>Запас<small>осталось 64%<\/small><\/h4><span class="lm-meter" role="meter"[^>]*aria-valuenow="64"><i style="width:64%">/, 'у запаса своя полоса');
  assert.match(h, /Тратится, когда дневной лимит исчерпан\. Действует до 29 декабря\./);
  assert.match(h, /<div class="lm-have"><span>осталось 80% · до 29 декабря<\/span><span>осталось 40% · без срока<\/span><\/div>/, 'несколько покупок — каждая со своим сроком');
  assert.match(h, /data-lmpack="k3" aria-label="Запас на ≈3 дневных лимита — 190 ₽"><b>190 ₽<\/b><span>Запас на ≈3 дневных лимита<\/span>/);
  assert.match(h, /data-lmpack="k33"[^>]*><b>210 ₽<\/b><span>Запас на ≈3,3 дневного лимита<\/span>/);
  assert.doesNotMatch(h, /data-lmpack="nil"/, 'предложение без размера (x == null) не показывается');
  assert.match(h, /Новый запас действует 30 дней\./);
  assert.match(h, /<h4>Сбросы лимита<small>2 на балансе<\/small><\/h4>/); assert.match(h, /id="lmAuto" checked><span>Автосброс, когда лимит закончится<\/span>/);
  assert.match(h, /id="lmUse">Использовать сейчас</); assert.match(h, /id="lmBuyReset">Купить сброс — 200 ₽</);
  assert.match(h, /Сброс возвращает до 50% дневного лимита и обнуляет счётчики Python, сайтов и картинок\./);
  assert.doesNotMatch(h, NO_UNITS); assert.doesNotMatch(h, /core-ring|data-ul=/);
  // сброс возвращает весь лимит; запас бессрочный; тариф без лимита — без полосы и без предложений
  const whole = limitsPage('ru', bill({ reserve: { has: true, pct: 100, until: null, list: [{ pct: 100, until: null }], offers: [], days: 30 } })); whole.ctx.openLimits();
  assert.match(whole.html('dbody'), /Сброс возвращает дневной лимит и обнуляет/); assert.match(whole.html('dbody'), /Тратится, когда дневной лимит исчерпан\. Действует без срока\./);
  const un = limitsPage('ru', bill({ unlimited: true, quota: { ...QUOTA, unlimited: true, pct: 0, left: 100 }, reserve: { has: false, pct: 0, until: null, list: [], offers: [{ id: 'nil', x: null, price: 990 }], days: 30 } })); un.ctx.openLimits();
  assert.match(un.html('dbody'), /^<div class="lm-sec"><div class="lm-use"><span>Дневной лимит<\/span><b>Без лимита<\/b><\/div><\/div><div class="lm-sec"><h4>Сбросы лимита/, 'без полосы и без блока «Запас»');
  // английская версия — те же блоки
  const en = limitsPage('en', full); en.ctx.openLimits();
  const e = en.html('dbody');
  for (const s of ['<span>Daily limit</span><b>37% used</b>', '<h4>Reserve<small>64% left</small></h4>', 'Used after the daily limit runs out. Valid until Dec 29.', 'aria-label="Reserve of ≈3 daily limits — 190 ₽"', '<span>Auto-reset when the limit runs out</span>', 'A reset restores up to 50% of your daily limit', '>Use now<']) assert.ok(e.includes(s), 'EN: ' + s);
  assert.doesNotMatch(e, NO_UNITS);
  // покупка: POST /api/pay/create { plan: 'pack', pack: <id предложения>, method }
  const sent = []; p.ctx.memApi = async (url, o) => { sent.push([url, JSON.parse(o.body)]); return { url: '/pay' }; };
  await p.ctx.lmBuy('pack', { innerHTML: '', textContent: '' }, { pack: 'k3' });
  assert.deepEqual(sent, [['/api/pay/create', { plan: 'pack', method: 'card', pack: 'k3' }]]);
  assert.match(read('public/js/19-limits.js'), /lmBuy\('pack', b, \{ pack: b\.dataset\.lmpack \}\)/, 'кнопка предложения передаёт его ключ');
});

test('«Мои платежи» и подтверждение оплаты: запас без чисел, старые Ultra-кредиты — архив', () => {
  const texts = (lang) => { const p = limitsPage(lang, bill()); const said = []; p.ctx.toast = (t) => said.push(t); return { p, said, what: (x) => p.ctx.lmWhat(x) }; };
  const ru = texts('ru'), en = texts('en');
  assert.equal(ru.what({ plan: 'pack', pack: true }), 'Запас'); assert.equal(en.what({ plan: 'pack', pack: true }), 'Reserve');
  assert.equal(ru.what({ plan: 'credits', qty: 500 }), 'Ultra-кредиты (архив)'); assert.equal(en.what({ plan: 'credits', qty: 500 }), 'Ultra credits (archived)');
  assert.equal(ru.what({ plan: 'reset', qty: 3 }), 'Сброс лимита × 3'); assert.equal(ru.what({ plan: 'pro', months: 3 }), 'Pro · 3 мес.');
  ru.p.ctx.resetsPaid({ plan: 'pack', pack: true }); en.p.ctx.resetsPaid({ plan: 'pack', pack: true }); ru.p.ctx.resetsPaid({ plan: 'reset' });
  assert.deepEqual(ru.said, ['Оплата прошла! Запас пополнен', 'Оплата прошла! Сброс на балансе — спишется сам, когда лимит закончится']);
  assert.deepEqual(en.said, ['Payment successful! Your reserve is topped up']);
});

test('тарифы, карточка тарифа и кабинет: «Базовый лимит» / «Лимит ×N» / «Без лимита», процент вместо «N из M сообщений»', () => {
  for (const [f, base, mult, unl, allModels, used] of [['public/js/13-billing.js', 'Базовый лимит', "'Лимит ×' + ", 'Без лимита', 'Все модели: ', 'Использовано ${q.pct}% · обновится в 00:00 МСК'],
    ['public/en/js/13-billing.js', 'Base limit', "'×' + ", 'No limit', 'All models: ', '${q.pct}% used · resets at 00:00 Moscow time']]) {
    const src = read(f);
    for (const s of [base, mult, unl, allModels, used]) assert.ok(src.includes(s), f + ': ' + s);
    assert.match(src, /const planLimit = \(p\) => (p\.metered \? \([^)]*\) : )?\(p\.unlimited \? '[^']+' : p\.base \|\| p\.mult == null \? /, f + ': лимит тарифа — только относительно базового');
    assert.doesNotMatch(src, /Ultra-модели|Ultra models|modelTierBadge/, f + ': классы не рекламируются в составе тарифа');
    assert.match(src, /\$\('pcBar'\)\.style\.width = q\.pct \+ '%'; \$\('pcBarW'\)\.className = 'pc-bar' \+ \(q\.state === 'full' \? ' out' : q\.state === 'warn' \? ' low' : ''\)/, f + ': полоса карточки — по quota');
    assert.match(src, /const resetGives = \(\) => \{ const p = BILL\?\.resets\?\.pct \?\? 100;/, f + ': что возвращает сброс — по resets.pct');
  }
  for (const [f, row, at] of [['public/js/10-account.js', '<span>Дневной лимит</span><b>Использовано ${q.pct}%</b>', 'обновится в 00:00 МСК'], ['public/en/js/10-account.js', '<span>Daily limit</span><b>${q.pct}% used</b>', 'resets at 00:00 Moscow time']]) {
    const src = read(f);
    assert.ok(src.includes(row) && src.includes(at), f + ': дневной лимит — процентом');
    assert.match(src, /gwMeter\(q\.pct, q\.state, '[^']+', 'lm-meter'\)/, f + ': с той же полосой');
    assert.doesNotMatch(src, /bar\('m'/, f + ': счётчика сообщений нет');
    assert.match(src, /\$\{day\}\$\{bar\('c', /, f + ': Python, сайты и картинки остаются штуками');
  }
  for (const p of SHELL) assert.doesNotMatch(read(p), /1000 сообщений|1000 messages/, p + ': подсказка у сброса — без числа сообщений');
});

test('в интерфейсе чата (RU и EN) нет «сообщений» как единицы лимита и нет Ultra-кредитов', () => {
  const UNIT = [/сообщени[йяе] (в день|лимита|на сегодня|сегодня|из лимита)/i, /(бесплатны[ех]|дневны[ех]) сообщени/i, /\+\s?50 сообщений/, /сообщени[йя] (закончились|без ограничений)/i, /пакет[аыов]* сообщений/i,
    /messages? (a day|per day|left today|today|of your limit|of today)/i, /free messages|unlimited messages|message packs?|\+50 messages/i, /same messages/i, /тратят те же сообщения/i,
    /Ultra[- ]кредит(?!ы \(архив\))|Ultra credits(?! \(archived\))|[' ]кр\.'|' cr'/i];
  for (const f of [...CLIENT, ...SHELL, 'public/agent.js', 'public/cloud.js', 'public/folder.js', 'public/en/agent.js', 'public/en/cloud.js', 'public/en/folder.js']) {
    const src = read(f).split('\n').filter((l) => !/^\s*(\/\/|\/\*|\*)/.test(l)).map((l) => l.replace(/\s\/\/ .*$/, '')).join('\n'); // комментарии — не интерфейс
    for (const re of UNIT) assert.doesNotMatch(src, re, f + ': ' + re);
  }
});
