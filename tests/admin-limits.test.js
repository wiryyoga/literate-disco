'use strict';
// Классы моделей и подсказки о расходе лимита в панели управления.
// node --test tests/admin-limits.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const files = (dir) => fs.readdirSync(path.join(root, dir)).filter((n) => /\.(js|css)$/.test(n)).map((n) => dir + '/' + n);
const LIM = require('../public/admin/limits.js');
const legacy = () => read('public/admin/v-legacy.js');
const PLANS = [
  { id: 'free', name: 'Free', price: 0, msgs: 20 },
  { id: 'pro', name: 'Pro', price: 390, msgs: 300 },
  { id: 'max', name: 'Max', price: 990, msgs: 1000 },
  { id: 'ultra', name: 'Ultra', price: 6666, msgs: null, ultra: true },
];

test('панель: Ultra-кредитов нет — ни слов, ни полей, ни обращений к удалённым маршрутам', () => {
  for (const f of ['public/panel.html', ...files('public/admin'), ...files('admin')]) {
    const src = read(f);
    assert.doesNotMatch(src, /кредит|credits|ctxCredits|maxBuy/i, f + ': кредиты удалены');
    assert.doesNotMatch(src, /\/api\/admin\/ultra\//, f + ': маршрутов /api/admin/ultra/* больше нет');
    assert.doesNotMatch(src, /u_(price|cost|maxBuy|ctx[A-Za-z]*)|ul(Grant|Who|Stats|msg)\b|data-ucalc|ultraMargin|loadUlStats/, f + ': поля и расчёты кредитов удалены');
  }
});

test('тарифы: карточка «Доступ старых тарифов» — только «Включено» и потолок длины ответа; в тарифе нет поля кредитов', () => {
  const src = legacy();
  assert.match(src, /<h2>Доступ старых тарифов<\/h2>/); assert.doesNotMatch(src, /Доступ старых тарифов и/);
  assert.deepEqual([...new Set(src.match(/name="u_[A-Za-z]+"/g))], ['name="u_on"', 'name="u_maxOut"'], 'настройки Ultra: включено и maxOut');
  assert.ok(src.includes('ultra: { on: f.u_on.checked, maxOut: +f.u_maxOut.value || 8000 } });'), 'сохранение отправляет ultra: { on, maxOut }');
  assert.ok(src.includes("const U = Object.assign({ on: false, maxOut: 8000 }, c.ultra || {});"));
  // поля карточки тарифа, которые уходят на сервер
  const card = src.slice(src.indexOf('data-pid="${p.id}"'), src.indexOf('<h2>Оплата на несколько месяцев</h2>'));
  const keys = [...card.matchAll(/data-k="([a-z]+)"/g)].map((m) => m[1]).concat([...card.matchAll(/num\(p, '([a-z]+)'/g)].map((m) => m[1]));
  assert.deepEqual([...new Set(keys)].sort(), ['code', 'days', 'desc', 'images', 'msgs', 'name', 'nofair', 'price', 'sites', 'ultra']);
  assert.match(card, /data-k="ultra"\$\{p\.ultra \? ' checked' : ''\}> Доступ к ранее ограниченным моделям/, 'доступ к Ultra-моделям остаётся');
  assert.match(card, /data-k="nofair"/, '«Безлимит без потолка» остаётся');
  assert.match(src, /скрыт с продажи/);
  // пробные тарифы: проверки «дешевле себестоимости» больше нет
  assert.doesNotMatch(src, /Худший случай|worst/); assert.match(src, /Пробные тарифы/); assert.match(src, /const trialMargin = /);
});

test('модели: цена и доступ без селектора класса при создании, изменении и импорте', async()=>{
  const src=legacy();assert.doesNotMatch(src,/modelTier|data-mtier|data-mbadge|Класс модели/);
  for(const call of ['priceFields(m)',"priceFields({}, 'add')","priceFields({}, 'imp')"])assert.ok(src.includes(call));
  for(const weekly of [true,false]){
    const patch=[],S={weekly,plans:PLANS},checks=PLANS.map(p=>({value:p.id,checked:true}));
    const weight={value:'3',reportValidity:()=>true}, fields={'[data-mweight]':weight,'[data-mplans]':{},'[data-mpct]':{}};
    const bind=Function('qs','qsa','post','S','LIM','toast','fail',src.slice(src.indexOf('function bindPrice('),src.indexOf('\n}',src.indexOf('function bindPrice('))+2)+';return bindPrice;')(
      k=>fields[k],()=>checks,async(url,obj,method)=>{assert.equal(method,'PATCH');patch.push(obj);},S,LIM,()=>{},()=>e=>{throw e});
    const data=bind({dataset:{id:'m'}}),key=weekly?'messageCost':'weight';
    assert.equal(data()[key],3);
    for(const n of [0,weekly?8:2.5]){weight.value=String(n);await weight.onchange({target:weight});assert.deepEqual(patch.at(-1),{[key]:n});}
    checks[0].checked=false;await checks[0].onchange({target:checks[0]});assert.deepEqual(patch.at(-1),{plans:PLANS.slice(1).map(p=>p.id)});
  }
});

test('цена ноль и перенос старых ограничений',()=>{
  assert.match(LIM.modelHint({messageCost:0,plans:['free']},PLANS),/не тратит/);
  const m={legacyRestricted:true,weight:2};assert.deepEqual(LIM.modelPlans(m,PLANS),[PLANS[3]]);
  assert.match(LIM.modelHint(m,PLANS,false),/Доступ отключён/);
  assert.match(LIM.planHint(300,20,false,[0,3],300),/есть модели без списаний/);
});

test('подсказки администратору: пользователь видит проценты, «Запас» и долю за сброс; пересчёт при вводе', () => {
  const src = legacy();
  assert.ok(src.includes('Пользователи не видят числа сообщений и вес моделей — только процент дневного лимита. В карточках тарифов у них: «Базовый лимит», «Лимит ×15» (считается от тарифа Free) или «Без лимита».'));
  assert.ok(src.includes('Пользователь видит их как «Запас»: размер — в дневных лимитах своего тарифа.'));
  assert.ok(src.includes("${num(p, 'msgs', 'Сообщений в день')}<small class=\"hint\" data-plim"), 'подсказка у «Сообщений в день»');
  assert.equal((src.match(/<small class="hint" data-mpct/g) || []).length, 3);
  assert.match(src, /id="addPct"/); assert.match(src, /id="impPct"/); assert.match(src, /<div class="sub" id="rstLook">/);
  assert.ok(src.includes('hint.textContent=LIM.modelHint({...data(),legacyRestricted:legacy},S.plans,S.ultraOn);'));
  // пересчёт при вводе
  assert.ok(src.includes("$('plansF').addEventListener('input', limLook); limLook();"));
  assert.match(src, /weight\.oninput=refresh;/);
  assert.ok(src.includes("qsa('#mlist .model').forEach(bindPrice);"));
  assert.ok(src.includes('settings = bindPrice(f)')); assert.ok(src.includes("settings = bindPrice($('impFoot'))"));
  assert.match(src, /LIM\.planHint\(val\(el, 'msgs'\), baseMsgs, id === 'free'/); assert.match(src, /LIM\.resetHint\(\+f\.resetMsgs\.value \|\| 1000,/);
  // расчёты подключены до раздела, который ими пользуется
  const html = read('public/panel.html'), a = html.indexOf('<script src="/admin/limits.js?v='), b = html.indexOf('<script src="/admin/v-legacy.js?v=');
  assert.ok(a > 0 && a < b, 'limits.js подключён раньше v-legacy.js');
});

test('процент за шаг: вес / сообщений в день × 100, один знак, не меньше 0,1', () => {
  assert.equal(LIM.stepPct(3, 300), 1); assert.equal(LIM.stepPct(3, 1000), 0.3);
  assert.equal(LIM.stepPct(1, 300), 0.3); assert.equal(LIM.stepPct(30, 300), 10); assert.equal(LIM.stepPct(1, 20), 5);
  assert.equal(LIM.stepPct(0.1, 1000), 0.1, 'меньше 0,1 не бывает'); assert.equal(LIM.stepPct(10000, 1000), 1000, 'вес до 10000');
  assert.equal(LIM.stepPct(3, null), null, 'тариф без лимита'); assert.equal(LIM.stepPct(3, ''), null); assert.equal(LIM.stepPct(0, 300), null);
  assert.equal(LIM.fmt(0.3), '0,3'); assert.equal(LIM.fmt(1), '1');
});

test('подсказка у «Стоимости запроса»: процент за шаг одинаков для всех тарифов (база — лимит Pro)', () => {
  const on = (m) => LIM.modelPlans(m, PLANS);
  assert.deepEqual(on({ plans: ['free', 'pro', 'max'] }).map((p) => p.id), ['pro', 'max'], 'платные тарифы модели');
  assert.deepEqual(on({ plans: ['free'] }).map((p) => p.id), ['free'], 'модель только на бесплатном — показываем его');
  assert.deepEqual(on({ plans: ['pro', 'max'], legacyRestricted: true }).map((p) => p.id), ['ultra'], 'Ultra-модель — только тарифы с доступом к Ultra');
  assert.equal(LIM.stepHint(3, on({ plans: ['free', 'pro', 'max'] })), 'Пользователь увидит ≈ 1% за шаг — одинаково на Pro, Max');
  assert.equal(LIM.stepHint(3, on({ plans: ['pro', 'max', 'ultra'] })), 'Пользователь увидит ≈ 1% за шаг — одинаково на Pro, Max, без лимита на Ultra');
  assert.equal(LIM.stepHint(30, on({ plans: [], legacyRestricted: true })), 'Без лимита на Ultra — расход пользователю не показывается');
  assert.equal(LIM.stepHint(500, on({ plans: ['pro', 'max'] })), 'Пользователь увидит ≈ 166,7% за шаг — одинаково на Pro, Max. На Pro дневного лимита не хватит даже на один запрос');
  assert.equal(LIM.stepHint(3, []), 'Модель не входит ни в один тариф — пользователи её не видят');
  assert.equal(LIM.stepHint(0, PLANS), 'Укажите стоимость запроса — от 0,1');
});

test('подсказка у «Сообщений в день»: подпись тарифа у пользователя (×N от Free) и разброс шага', () => {
  assert.equal(LIM.mult(300, 20), 15); assert.equal(LIM.mult(1000, 20), 50); assert.equal(LIM.mult(30, 20), 1.5); assert.equal(LIM.mult(250, 20), 13); assert.equal(LIM.mult(300, null), null);
  assert.equal(LIM.planLook(20, 20, true), 'Базовый лимит'); assert.equal(LIM.planLook(300, 20, false), 'Лимит ×15');
  assert.equal(LIM.planLook(30, 20, false), 'Лимит ×1,5'); assert.equal(LIM.planLook(null, 20, false), 'Без лимита'); assert.equal(LIM.planLook('', 20, true), 'Без лимита');
  assert.equal(LIM.planHint(300, 20, false, [1, 3, 30], 300), 'Пользователь видит «Лимит ×15» · один шаг — от 0,3% до 10% за запрос, одинаково на всех тарифах');
  assert.equal(LIM.planHint(20, 20, true, [1], 300), 'Пользователь видит «Базовый лимит» · один шаг — 0,3% за запрос, одинаково на всех тарифах');
  assert.equal(LIM.planHint(1000, 20, false, [], 300), 'Пользователь видит «Лимит ×50» · один шаг модели с весом 1 — 0,3% за запрос, одинаково на всех тарифах');
  assert.equal(LIM.planHint(null, 20, false, [30]), 'Пользователь видит «Без лимита» — без процентов и ползунка');
  assert.equal(LIM.planHint(20, 20, true, [1, 30], 300), 'Пользователь видит «Базовый лимит» · один шаг — от 0,3% до 10% за запрос, одинаково на всех тарифах');
});

test('подсказка у сброса: весь дневной лимит или «до N%», если сброс меньше лимита тарифа', () => {
  assert.equal(LIM.resetPct(1000, 300), 100); assert.equal(LIM.resetPct(500, 1000), 50); assert.equal(LIM.resetPct(1000, null), null);
  assert.equal(LIM.resetHint(1000, PLANS), 'Пользователь видит: «Сброс возвращает дневной лимит»');
  assert.equal(LIM.resetHint(500, PLANS), 'Пользователь видит: «Сброс возвращает дневной лимит» — на Free, Pro; «возвращает до 50% дневного лимита» — на Max');
  assert.equal(LIM.resetHint(100, PLANS.slice(1)), 'Пользователь видит: «возвращает до 33% дневного лимита» — на Pro; «возвращает до 10% дневного лимита» — на Max');
});
