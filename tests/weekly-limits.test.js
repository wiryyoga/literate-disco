'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { copyApp, rm } = require('../test/helpers');

const DAY = 86400000;
const monday = Date.parse('2026-12-21T00:00:00+03:00');
const model = { id: 'test', name: 'Test', messageCost: 3, weight: 99, think: 'effort' };
const noPeriod = /недел|понедельник|суточн|дневн|каждый день|week|daily|monday/i;
function singleLimit(value) {
  assert.equal(value.weekly, true);
  for (const field of ['dayUsed', 'dayLimit', 'dayEnds', 'dailyBlocked', 'daily']) assert.equal(field in value, false, field);
}
function app(t, enabled = true, before = () => {}) {
  const root = copyApp();
  const original = process.env.PREMIER_WEEKLY_LIMITS;
  process.env.PREMIER_WEEKLY_LIMITS = enabled ? '1' : '0';
  const bill = require(path.join(root, 'billing')), store = require(path.join(root, 'db'));
  if (original == null) delete process.env.PREMIER_WEEKLY_LIMITS;
  else process.env.PREMIER_WEEKLY_LIMITS = original;
  const real = Date.now;
  let now = monday - 1;
  Date.now = () => now;
  t.after(() => { bill.flush(); store.db.close(); rm(root); Date.now = real; });
  const u = { id: 'qa', login: 'weekly-test', created: '2026-12-19' };
  store.users.put(u);
  const init = () => bill.init({ loadSettings: () => ({}) });
  before(store, bill.today());
  init();
  const q = () => bill.quotaOf(store.users.get(u.id));
  return { bill, store, u, q, init, at: ms => { now = ms; } };
}

test('Только понедельник 00:00 МСК обнуляет расход, возврат учитывается в исходном периоде', t => {
  const { bill, u, q, at } = app(t);
  const old = bill.charge(u, model);
  assert.equal(q().used, 3);
  assert.equal(q().ends, monday);
  at(monday);
  assert.equal(q().used, 0);
  assert.equal(q().ends, monday + 7 * DAY);
  const current = bill.charge(u, model);
  bill.refund(u, old);
  assert.equal(q().used, 3);
  at(monday + DAY - 1);
  assert.equal(q().used, 3);
  at(monday + DAY);
  assert.equal(q().used, 3);
  assert.equal(q().ends, monday + 7 * DAY);
  bill.charge(u, model);
  bill.refund(u, current);
  assert.equal(q().used, 3);
});

test('Весь лимит доступен сразу, в том числе для раундов инструментов; отказ с датой RU/EN', t => {
  const { bill, u, at, q } = app(t);
  const { localizeResponse } = require('../language');
  const en = err => localizeResponse({ url: '/api/chat?lang=en', headers: {} }, err).error;
  at(monday);
  const plans = bill.publicPlans(true);
  assert.deepEqual(plans.map(p => p.msgs), [225, 1350, 4500, 45000]);
  const translated = localizeResponse({ url: '/api/plans?lang=en', headers: {} }, { plans });
  for (const p of [...plans, ...translated.plans]) {
    singleLimit(p);
    assert.equal(p.ends, monday + 7 * DAY);
    assert.doesNotMatch(p.desc, noPeriod);
  }
  assert.match(translated.plans.find(p => p.id === 'ultra').desc, /highest limit/);
  bill.add(u.id, 'm', 56);
  assert.deepEqual([bill.left(u, 'm'), q().state, q().out], [169, 'ok', false]);
  const ch = bill.charge(u, model);
  assert.equal(ch.ok, true);
  bill.add(u.id, 'm', 162);
  assert.equal(bill.chargeRound(u, ch), true);
  assert.equal(bill.left(u, 'm'), 1);
  assert.equal(bill.chargeRound(u, ch), false);
  const denied = bill.charge(u, model);
  assert.deepEqual(ch.shortage, denied);
  singleLimit(denied);
  assert.equal(denied.ends, monday + 7 * DAY);
  assert.match(denied.error, /28\.12\.2026 в 00:00 МСК.*запас/);
  assert.match(en(denied), /28\.12\.2026 at 00:00 Moscow time.*reserve/);
  assert.doesNotMatch(denied.error + en(denied), noPeriod);
  assert.equal(q().used, 224);
  assert.equal(bill.charge(u, { ...model, messageCost: 1 }).ok, true);
  assert.deepEqual([q().pct, q().state, q().used], [100, 'full', 225]);
  assert.equal(bill.charge(u, { ...model, modelTier: 'free' }).weight, 0);
  at(monday + DAY);
  assert.equal(bill.charge(u, model).code, 'limit');
  assert.equal(q().used, 225);
});

test('Старые записи совместимы с откатом, но разбивка по дням не ограничивает расход', t => {
  const { bill, store, u, q } = app(t);
  const key = 'week:' + monday + ':' + u.id;
  store.kv.set(key, { m: 100, days: { [bill.today()]: 56 }, gift: 3, referral: 6 });
  assert.equal(q().used, 100);
  assert.equal(bill.charge(u, model).ok, true);
  assert.deepEqual(store.kv.get(key), { m: 103, days: { [bill.today()]: 59 }, gift: 3, referral: 6 });
});

test('Настройки: множители от Free, числовая сводка, цены тарифов и прежние лимиты не меняются', t => {
  const { bill, u } = app(t);
  const old = bill.saveCfg({}).plans;
  bill.saveCfg({ weekly: { limits: { free: 100, pro: 750 } } });
  assert.deepEqual(bill.cfg().plans, old);
  assert.equal(bill.publicPlans().find(p => p.id === 'pro').mult, 7.5);
  bill.add(u.id, 'm', 10);
  const { quota, resetsAt } = bill.summary(u);
  singleLimit(quota);
  assert.deepEqual([quota.used, quota.limit, quota.ends, quota.pct, resetsAt], [10, 100, monday, 10, monday]);
  assert.throws(() => bill.saveCfg({ weekly: { limits: { pro: 10.2 } } }));
  assert.equal(bill.cfg().weekly.limits.pro, 750);
  assert.throws(() => bill.saveCfg({ weekly: { limits: { free: 0 } } }));
  assert.equal(bill.saveCfg({ weekly: { limits: { free: 1 } } }).weekly.limits.free, 1);
});

test('Сбросы не расходуются на прежнем пороге; картинки, код и сайты обнуляются отдельно', t => {
  const { bill, store, u, at, q } = app(t);
  at(monday);
  store.users.update(u.id, x => Object.assign(x, { plan: 'pro', until: monday + 30 * DAY, resetBal: 2, resetLots: [{ n: 2, msgs: 135 }] }));
  const spendTools = () => ['i', 'c', 's'].forEach(k => assert.ok(bill.commit(bill.reserve(u, k))));
  spendTools();
  bill.add(u.id, 'm', 337);
  assert.equal(bill.charge(u, model).receipts[0].source, 'plan');
  assert.equal(store.users.get(u.id).resetBal, 2);
  assert.equal(bill.useReset(u.id).ok, true);
  assert.deepEqual(bill.used(u.id), { m: 205, c: 0, s: 0, i: 0 });
  spendTools();
  bill.add(u.id, 'm', 1145);
  assert.equal(bill.charge(u, model).autoReset, true);
  assert.deepEqual(bill.used(u.id), { m: 1218, c: 0, s: 0, i: 0 });
  assert.equal(store.users.get(u.id).resetBal, 0);
  spendTools();
  at(monday + DAY);
  assert.deepEqual(bill.used(u.id), { m: 1218, c: 0, s: 0, i: 0 });
  assert.equal(q().ends, monday + 7 * DAY);
});

test('Цена и фактический уровень: при откате и последующем возврате запас пополняется точно, без расхода следующего дня', t => {
  const { bill, store, u, q } = app(t);
  const pack = n => ({ n, id: String(n), left: n, until: monday + DAY });
  store.users.update(u.id, x => { x.msgPacks = [pack(4), pack(8)]; });
  bill.add(u.id, 'm', 56);
  assert.equal(bill.charge(u, model).receipts[0].source, 'plan');
  assert.equal(bill.packLeft(store.users.get(u.id)), 12);
  bill.add(u.id, 'm', 166);
  const ch = bill.charge(u, model, { effort: 'xhigh' });
  assert.equal(ch.weight, 6);
  assert.equal(bill.packLeft(store.users.get(u.id)), 6);
  bill.adjustEffort(u, ch, model, 'high');
  assert.equal(bill.chargedOf(ch), 5);
  bill.adjustEffort(u, ch, model, 'medium');
  assert.equal(bill.packLeft(store.users.get(u.id)), 9);
  assert.equal(bill.chargedOf(ch), 3);
  bill.refund(u, ch);
  assert.deepEqual(store.users.get(u.id).msgPacks.map(p => p.left), [4, 8]);
  assert.equal(q().used, 225);
});

test('Подарок Ultra и реферальная выдача: без повторного начисления за сутки, обновление в понедельник', t => {
  const { bill, store, u, q, at } = app(t);
  bill.saveCfg({ weekly: { ultraGift: 6, refBonus: 9 } });
  store.users.update(u.id, x => Object.assign(x, { plan: 'ultra', until: monday + 30 * DAY }));
  store.db.prepare('INSERT INTO referrals(id, ref, at) VALUES(?,?,?)').run(u.id, 'inviter', Date.now());
  at(monday);
  assert.deepEqual([q().giftLeft, q().referralLeft], [6, 9]);
  bill.add(u.id, 'm', 11250);
  assert.equal(bill.charge(u, model).receipts[0].source, 'plan');
  assert.deepEqual([q().giftLeft, q().referralLeft], [6, 9]);
  bill.add(u.id, 'm', 33747);
  assert.equal(bill.charge(u, model, { effort: 'xhigh' }).receipts[0].source, 'gift');
  assert.equal(bill.charge(u, model).receipts[0].source, 'referral');
  at(monday + DAY);
  assert.deepEqual([q().giftLeft, q().referralLeft], [0, 6]);
  at(monday + 7 * DAY);
  assert.deepEqual([q().giftLeft, q().referralLeft], [6, 9]);
});

const seed = (store, day) => store.kv.set('usage:' + day, { qa: { m: 17, c: 2, i: 1, s: 1 }, other: { m: 2 } });
test('Миграция: очищает дневные счётчики всех один раз, повторный запуск сохраняет новый расход', t => {
  const { bill, store, init, u } = app(t, true, seed);
  assert.equal(store.kv.get('mig:weeklyLimits').day, bill.today());
  assert.equal(store.kv.get('weekly:before:' + bill.today()).qa.m, 17);
  assert.deepEqual(bill.used(u.id), { m: 0, c: 0, i: 0, s: 0 });
  assert.equal(bill.used('other').m, 0);
  bill.charge(u, model); bill.add(u.id, 'i'); bill.flush();
  init();
  assert.deepEqual(store.kv.get('usage:' + bill.today()).qa, { m: 3, c: 0, i: 1, s: 0 });
  assert.equal(bill.used(u.id).m, 3);
});
test('Флаг выключен: дневной вес, API и счётчики legacy, без перехода', t => {
  const { bill, store, u, q } = app(t, false, seed);
  assert.equal(store.kv.get('mig:weeklyLimits', null), null);
  assert.equal(bill.used(u.id).m, 17);
  assert.equal(q().weekly, undefined);
  assert.equal(bill.charge(u, { ...model, weight: 0.5 }, { effort: 'high' }).weight, 0.5);
  assert.equal(bill.used(u.id).m, 17.5);
  assert.equal(store.kv.keys('week:').length, 0);
});

test('Одинаковые окна и причины отказа в чате и публичном API, без расхода ключа', async t => {
  const { seed, startServer } = require('../test/helpers');
  const dir = copyApp();
  seed(dir);
  const store = require(path.join(dir, 'db'));
  store.kv.set('models', [{ ...model, slug: 'test', modelId: 'test', apiKey: 'test', baseUrl: 'http://127.0.0.1:1/v1' }]);
  const s = await startVerified(dir, { PREMIER_WEEKLY_LIMITS: '1', PROBE_MODELS: 'off', CLOUD_RUNNER: 'off' });
  t.after(async () => { await s.stop(); store.db.close(); rm(dir); });
  const admin = await s.req('POST', '/api/admin/login', { body: { password: 'Test-Admin-Pass-2026' } });
  const take = amount => s.req('POST', '/api/admin/usage', {
    headers: { Authorization: 'Bearer ' + admin.json.token }, body: { uid: 'u1', action: 'take', amount }
  });
  const token = 'tok1', messages = [{ role: 'user', content: 'quota' }];
  const { key, item } = (await s.req('POST', '/api/dev/keys', { token, body: { name: 'Demo', req_cap: 1 } })).json;
  const stale = await s.req('POST', '/api/chat?lang=en', { token, body: { model: model.id, messages, quotedCost: 1 } });
  assert.equal(stale.status, 412);
  assert.match(stale.json.error, /price changed.*No messages were charged/);
  assert.equal((await s.req('GET', '/api/billing', { token })).json.quota.used, 0);
  const { plans } = (await s.req('GET', '/api/plans?lang=en')).json;
  assert.match(plans.find(p => p.id === 'pro').desc, /higher limit/);
  for (const amount of [224, 1]) {
    assert.equal((await take(amount)).status, 200);
    const q = (await s.req('GET', '/api/billing', { token })).json.quota;
    const { usage } = (await s.req('GET', '/api/dev/state', { token })).json;
    for (const x of [q, usage, ...plans]) {
      singleLimit(x);
      assert.equal(x.ends, q.ends);
    }
    assert.deepEqual([usage.used, usage.limit, usage.resets_at], [q.used, q.limit, q.ends]);
    const date = new Date(q.ends).toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow' });
    const chat = await s.req('POST', '/api/chat?lang=en', { token, body: { model: model.id, messages, mid: 'quota' + amount } });
    assert.equal(chat.status, 402);
    singleLimit(chat.json);
    assert.equal(chat.json.resetsAt, q.ends);
    assert.ok(chat.json.error.includes(date + ' at 00:00 Moscow time'));
    const before = Date.now();
    const api = await s.req('POST', '/v1/chat/completions', { headers: { Authorization: 'Bearer ' + key }, body: { model: 'test', messages } });
    assert.equal(api.status, 429);
    const retry = Number(api.headers.get('retry-after'));
    assert.ok(retry >= Math.ceil((q.ends - Date.now()) / 1000) && retry <= Math.ceil((q.ends - before) / 1000));
    assert.ok(api.json.error.message.includes(date + ' в 00:00 МСК'));
    assert.ok(api.json.error.message.includes(chat.json.error));
    assert.doesNotMatch(api.json.error.message, noPeriod);
    assert.equal(store.db.prepare('SELECT sum(requests) AS n FROM api_key_spend WHERE key_id=?').get(item.id).n || 0, 0);
  }
});

test('RU/EN: чат и кабинет показывают проценты вместо количества сообщений', () => {
  const fs = require('node:fs'), vm = require('node:vm');
  const root = path.join(__dirname, '..', 'public');
  const q = { used: 42, limit: 225, pct: 18, state: 'ok', ends: monday };
  for (const lang of ['ru', 'en']) {
    const file = name => fs.readFileSync(path.join(root, lang === 'en' ? 'en' : '', name), 'utf8');
    const src = file('chat.html').match(/src="([^"?]+weekly-limits\.js)\?v=\d+"/)[1];
    assert.ok(file('developers.html').includes(src));
    const nodes = {};
    const document = { documentElement: { lang }, querySelector: key => nodes[key] ||= {} };
    const gwMeter = pct => `<span role="meter">${pct}</span>`;
    const ui = vm.runInNewContext(fs.readFileSync(path.join(root, src), 'utf8') + '\nWeeklyUI', { document, gwMeter });
    assert.equal(ui.usage(q), lang === 'ru' ? 'Использовано 18%' : '18% used');
    const date = lang === 'ru' ? 'Обновится 21 декабря в 00:00 МСК' : 'Resets Dec 21 at 00:00 MSK';
    assert.equal(ui.renew(q.ends), date);
    assert.equal(ui.renew(undefined), '');
    assert.match(ui.renew(q.ends + 7 * DAY), /28/);
    assert.ok(ui.blocked(q.ends, true).includes(date));
    assert.match(ui.blocked(q.ends, true), lang === 'ru' ? /сброс.*запас/ : /reset.*reserve/);
    const decimal = lang === 'ru' ? ',' : '.';
    assert.equal(ui.share(5, q.limit), '2' + decimal + '22%');
    assert.equal(ui.share(0, q.limit), '0%');
    assert.equal(ui.share(1, 45000), '<0' + decimal + '01%');
    assert.equal(ui.share(450, q.limit), '200%');
    assert.equal(ui.share(1, 0), '—');
    assert.equal(ui.spent({ used: 0, limit: 100 }), '0%');
    assert.equal(ui.spent({ used: 1, limit: 45000 }), '<1%');
    assert.equal(ui.spent({ used: 999, limit: 1000 }), '99%');
    assert.equal(ui.spent({ used: 110, limit: 100 }), '100%');
    const reset = ui.resetHelp({ amount: 135 }, 1350);
    const details = ui.details({ ...q, giftLeft: 45, referralLeft: 9 });
    assert.match(reset, /10%/);
    assert.match(details, /18%.*20%.*4%/s);
    assert.equal(details.match(/role="meter"/g).length, 1);
    assert.ok(details.includes(date));
    assert.match(ui.details({ ...q, used: 180, pct: 80, state: 'warn' }), /warn.*80%/s);
    assert.match(ui.details({ ...q, used: 225, pct: 100, state: 'full' }), /full.*100%/s);
    ui.landing(q.ends);
    assert.ok(nodes['.tnote'].textContent.includes(ui.renew(q.ends, true)));
    const copy = Object.values(nodes).map(n => n.textContent);
    const visible = [reset, details, ui.usage(q), ui.blocked(q.ends, true), ui.ofLimit(3, q.limit), ...copy].join(' ');
    assert.doesNotMatch(visible, /135|225|сообщени|messages?|NaN|Infinity|недел|сегодня|суточн|week|daily|today|Monday|25%/i);
  }
});

function startVerified(dir,opts={}){return require('../test/helpers').startServer(dir,port=>({...typeof opts==='function'?opts(port):opts,NODE_OPTIONS:'--require="'+require.resolve('../tests/fixtures/verified-telegram.cjs')+'"'}));}
