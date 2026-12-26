// Лимиты в процентах и отмена Ultra-кредитов (billing.js): пользователь видит только долю дневного лимита,
// сообщения и вес моделей — внутренняя единица. Запуск: npm test (или node --test tests/limits-percent.test.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { copyApp, rm } = require('../test/helpers');

const DAY = 864e5;
const LIGHT = { id: 'l', name: 'Лёгкая', weight: 1, plans: ['free', 'pro', 'max', 'ultra'] };
const HEAVY = { id: 'h', name: 'Тяжёлая', weight: 3, plans: ['free', 'pro', 'max', 'ultra'] };
const CLAUDE = { id: 'c', name: 'Claude', weight: 500, ultra: true, plans: ['ultra'] };

async function app(t, models = [LIGHT, HEAVY]) {
  const dir = copyApp();
  const bill = require(path.join(dir, 'billing.js')), store = require(path.join(dir, 'db.js'));
  bill.init({ loadSettings: () => ({}), saveSettings() {} });
  store.kv.set('models', models);
  t.after(() => { try { bill.flush(); } catch {} store.db.close(); rm(dir); });
  let n = 0;
  const mk = (o = {}) => { n++; const id = 'u' + n + Math.random().toString(16).slice(2, 6); store.users.put({ id, login: 'user' + n + '_' + id, email: id + '@example.com', created: new Date().toISOString(), ...o, id }); return store.users.get(id); };
  const get = (u) => store.users.get(u.id);
  const pay = (u, o) => { const id = 'p' + Math.random().toString(16).slice(2, 10); store.payments.put({ id, uid: u.id, status: 'PENDING', created: Date.now(), ...o }); return bill.apply(store.payments.get(id), 'CONFIRMED'); };
  return { bill, store, mk, get, pay };
}
const on = (plan) => ({ plan, until: Date.now() + 10 * DAY });
// в ответе клиенту нет ни одного поля с числом сообщений, весом модели или кредитами
const noNumbers = (o) => { const s = JSON.stringify(o); for (const k of ['"m"', '"msgs"', '"resetMsgs"', '"weight"', '"credits"', '"packs":{', '"bal"', '"n":1000']) assert.ok(!s.includes(k), 'в ответе осталось ' + k + ': ' + s.slice(0, 300)); };

test('ползунок: процент дневного лимита, жёлтый с 80 %, красный на 100 %; чисел сообщений в ответе нет', async (t) => {
  const { bill, mk, get } = await app(t);
  const u = mk(on('pro')); // Pro — 300 в день
  let b = bill.summary(get(u));
  assert.deepEqual(b.quota, { unlimited: false, pct: 0, left: 100, state: 'ok', blocked: [], out: false, bonus: false });
  assert.deepEqual(Object.keys(b.used).sort(), ['c', 'i', 's']); assert.deepEqual(Object.keys(b.limits).sort(), ['c', 'i', 's']);
  assert.equal(b.unlimited, false); noNumbers({ ...b, resets: { ...b.resets, packs: [] } });
  bill.add(u.id, 'm', 1); assert.equal(bill.quotaOf(get(u)).pct, 1, 'любой расход виден: не 0 %');
  bill.add(u.id, 'm', 110); assert.equal(bill.quotaOf(get(u)).pct, 37);
  bill.add(u.id, 'm', 127); b = bill.quotaOf(get(u)); assert.equal(b.pct, 79); assert.equal(b.state, 'ok');
  bill.add(u.id, 'm', 2); b = bill.quotaOf(get(u)); assert.equal(b.pct, 80); assert.equal(b.state, 'warn', 'с 80 % — жёлтый');
  bill.add(u.id, 'm', 58); b = bill.quotaOf(get(u)); // осталось 2: лёгкая модель пройдёт, тяжёлая (вес 3) — нет
  assert.equal(b.pct, 99, 'пока что-то осталось — не 100 %'); assert.equal(b.state, 'warn'); assert.deepEqual(b.blocked, ['h']); assert.equal(b.out, false);
  const heavy = bill.charge(get(u), HEAVY, { burst: false });
  assert.equal(heavy.code, 'limit'); assert.equal(heavy.heavy, true); assert.doesNotMatch(heavy.error, /\d|сообщен/i, 'отказ без чисел и без слова «сообщения»');
  assert.equal(bill.charge(get(u), LIGHT, { burst: false }).ok, true); assert.equal(bill.charge(get(u), LIGHT, { burst: false }).ok, true);
  b = bill.quotaOf(get(u)); assert.equal(b.pct, 100); assert.equal(b.left, 0); assert.equal(b.state, 'full'); assert.equal(b.out, true); assert.deepEqual(b.blocked.sort(), ['h', 'l']);
  const out = bill.charge(get(u), LIGHT, { burst: false });
  assert.equal(out.code, 'limit'); assert.equal(out.heavy, undefined); assert.equal(out.error, 'Дневной лимит исчерпан. Он обновится в полночь по Москве.');
});

test('остаток меньше самой лёгкой модели — это уже 100 %; автосброс и бонус снимают блокировку', async (t) => {
  const { bill, mk, get } = await app(t, [HEAVY]);
  const u = mk(on('pro'));
  bill.add(u.id, 'm', 298); // осталось 2, а единственная модель весит 3
  let q = bill.quotaOf(get(u)); assert.equal(q.pct, 100); assert.equal(q.out, true);
  const r = mk({ ...on('pro'), resetBal: 1 }); bill.add(r.id, 'm', 300);
  q = bill.quotaOf(get(r)); assert.equal(q.pct, 100); assert.equal(q.out, false, 'на балансе сброс — автосброс пропустит запрос'); assert.deepEqual(q.blocked, []);
  const f = mk({ refBonus: { n: 50, until: Date.now() + DAY } }); bill.add(f.id, 'm', 20); // Free — 20 в день
  const b = bill.summary(get(f));
  assert.equal(b.quota.out, false); assert.equal(b.quota.bonus, true);
  assert.deepEqual(Object.keys(b.ref.bonus).sort(), ['pct', 'until']); assert.equal(b.ref.bonus.pct, 250, 'бонус 50 при лимите 20 — это 250 % дневного лимита');
});

test('тарифы наружу: базовый, множители и «без лимита»; число сообщений — только для панели', async (t) => {
  const { bill } = await app(t);
  let p = bill.publicPlans();
  assert.deepEqual(p.map((x) => [x.id, x.base, x.mult, x.unlimited]), [['free', true, 1, false], ['pro', false, 15, false], ['max', false, 50, false]], 'тариф Ultra закрыт, пока Ultra выключен');
  noNumbers(p);
  bill.saveCfg({ ultra: { on: true } });
  p = bill.publicPlans(); assert.deepEqual(p.map((x) => x.mult), [1, 15, 50, 500]); assert.equal(p[3].ultra, true);
  bill.saveCfg({ plans: [{ id: 'ultra', msgs: null }, { id: 'pro', msgs: 30 }] });
  p = bill.publicPlans(); assert.equal(p[1].mult, 1.5, 'дробный множитель — с одним знаком'); assert.equal(p[3].unlimited, true); assert.equal(p[3].mult, null);
  const adm = bill.publicPlans(true);
  assert.deepEqual(adm.map((x) => x.msgs), [20, 30, 1000, null]); assert.ok(!('mult' in adm[0]) && !('credits' in adm[3]));
  assert.equal(bill.summary({ id: 'nobody', plan: 'ultra', until: Date.now() + DAY }).quota.unlimited, true);
});

test('запас: процент остатка и срок; предложения — в дневных лимитах, покупка по ключу', async (t) => {
  const { bill, mk, get, pay } = await app(t);
  const u = mk(on('pro'));
  let r = bill.reserveInfo(get(u));
  assert.equal(r.has, false); assert.equal(r.pct, 0); assert.deepEqual(r.list, []);
  assert.deepEqual(r.offers.map((x) => [x.x, x.price]), [[3.3, 190], [10, 490], [33, 1390]], 'размер — в дневных лимитах тарифа (300 в день)');
  for (const o of r.offers) { assert.deepEqual(Object.keys(o).sort(), ['id', 'price', 'x']); assert.match(o.id, /^[0-9a-f]{10}$/); }
  assert.deepEqual(bill.packQuote(r.offers[0].id), { n: 1000, price: 190 }); assert.deepEqual(bill.packQuote(3000), { n: 3000, price: 490 });
  assert.throws(() => bill.packQuote('нет такого'), /Такого запаса нет/);
  pay(u, { plan: 'pack', amount: 190, pack: { n: 1000, days: 30 } });
  r = bill.reserveInfo(get(u)); assert.equal(r.has, true); assert.equal(r.pct, 100); assert.ok(Math.abs(r.until - (Date.now() + 30 * DAY)) < 60e3); assert.equal(r.list.length, 1);
  bill.add(u.id, 'm', 300); // дневной лимит исчерпан — дальше тратится запас
  for (let i = 0; i < 120; i++) assert.equal(bill.charge(get(u), HEAVY, { burst: false }).ok, true);
  const b = bill.summary(get(u));
  assert.equal(b.reserve.pct, 64, 'из 1000 осталось 640'); assert.equal(b.quota.pct, 100); assert.equal(b.quota.out, false, 'лимит исчерпан, но запас есть');
  assert.equal(bill.myPayments(u.id)[0].pack, true, 'в «Моих платежах» размер запаса не называется');
  noNumbers({ ...b, resets: { ...b.resets, packs: [] } });
  assert.equal(bill.reserveInfo({ id: 'x', plan: 'nope' }).offers[0].x, 50, 'Free: 1000 при 20 в день — 50 дневных лимитов');
});

test('сброс: какую долю дневного лимита он возвращает', async (t) => {
  const { bill, mk, get } = await app(t);
  assert.equal(bill.resetInfo(get(mk(on('pro')))).pct, 100, 'сброс (1000) больше лимита Pro (300) — возвращает весь');
  bill.saveCfg({ ultra: { on: true } });
  const r = bill.resetInfo(get(mk(on('ultra')))); assert.equal(r.pct, 10, '1000 из 10 000'); assert.ok(!('msgs' in r));
});

test('Ultra-модель без кредитов: тратит тот же дневной лимит по весу; выключена — недоступна', async (t) => {
  const { bill, mk, get } = await app(t, [LIGHT, CLAUDE]);
  const u = mk(on('ultra')), pro = mk(on('pro'));
  assert.equal(bill.charge(get(u), CLAUDE, { burst: false }).code, 'model', 'Ultra-модели выключены в панели');
  assert.deepEqual(bill.saveCfg({ ultra: { on: true, maxOut: 4000, price: 15, maxBuy: 100, ctxCredits: 2 } }).ultra, { on: true, maxOut: 4000 }, 'от настроек кредитов остались только «включено» и потолок ответа');
  assert.deepEqual(bill.ultraCfg(), { on: true, maxOut: 4000 });
  const ch = bill.charge(get(u), CLAUDE, { burst: false });
  assert.equal(ch.ok, true); assert.equal(ch.weight, 500); assert.ok(!('credits' in ch) && !('ultra' in ch) && !('took' in ch));
  assert.equal(bill.used(u.id).m, 500); assert.equal(bill.chargedOf(ch), 500);
  assert.equal(bill.chargeRound(get(u), ch), true); assert.equal(bill.used(u.id).m, 1000, 'раунд инструментов — ещё один вес');
  bill.refundRounds(get(u), ch); assert.equal(bill.used(u.id).m, 500); bill.refund(get(u), ch); assert.equal(bill.used(u.id).m, 0);
  bill.charge(get(u), CLAUDE, { burst: false });
  const b = bill.summary(get(u)); assert.equal(b.quota.pct, 5, '500 из 10 000'); assert.deepEqual(b.ultra, { on: true });
  assert.equal(bill.costPct(get(u), 500), 166.7, 'единая база Pro (300): 500 / 300'); assert.equal(bill.costPct(get(pro), 3), 1); assert.equal(bill.costPct(get(pro), 0.1), 0.1); assert.equal(bill.pctOf(get(pro), 0), 0);
  assert.equal(bill.charge(get(pro), CLAUDE, { burst: false }).code, 'model', 'на Pro Ultra-модель недоступна');
  bill.add(u.id, 'm', 9400); // осталось 100: Claude (вес 500) не пройдёт, лёгкая — пройдёт
  const no = bill.charge(get(u), CLAUDE, { burst: false }); assert.equal(no.code, 'limit'); assert.equal(no.heavy, true);
  assert.deepEqual(bill.quotaOf(get(u)).blocked, ['c']);
  assert.throws(() => bill.packQuote(undefined)); assert.equal(typeof bill.ultraCost, 'undefined'); assert.equal(typeof bill.ultraInfo, 'undefined');
});

test('миграция: кредиты тарифа → дневной лимит, цена модели в кредитах → вес, купленные кредиты → запас без срока', async (t) => {
  const { bill, store, mk, get } = await app(t, [LIGHT]);
  // состояние до обновления: Ultra — безлимит и 100 кредитов в день, у Max включён доступ и 20 кредитов, модель стоит 5 кредитов
  const c = bill.cfg();
  Object.assign(c.plans.find((p) => p.id === 'ultra'), { msgs: null, credits: 100, desc: 'Claude и 100 Ultra-кредитов каждый день' });
  Object.assign(c.plans.find((p) => p.id === 'max'), { ultra: true, credits: 20 });
  c.ultra = { on: true, price: 15, maxBuy: 10000, daily: 0, ctxFree: 20000, ctxStep: 10000, ctxCredits: 1, maxOut: 6000, cost: 5, minByMethod: {} };
  store.kv.set('plans', c);
  store.kv.set('models', [LIGHT, { id: 'c', name: 'Claude', ultra: true, credits: 5, weight: 1, plans: ['ultra'] }]);
  const u = mk({ ...on('ultra'), ultra: { bal: 7.5, bonus: 40, bonusUntil: Date.now() + DAY, giftDay: '2026-11-28', giftN: 100 }, ultraLog: [{ kind: 'buy', n: 10, at: 1 }] });
  const gift = mk({ ...on('ultra'), ultra: { bal: 0, bonus: 100 } }); // только кредиты тарифа — они сгорали сами, переносить нечего
  store.kv.del('mig:noCredits'); bill.init({ loadSettings: () => ({}), saveSettings() {} });
  const n = bill.cfg(), up = n.plans.find((p) => p.id === 'ultra'), mx = n.plans.find((p) => p.id === 'max');
  assert.equal(up.msgs, 10000, '100 кредитов в день × 100'); assert.equal(mx.msgs, 3000, '1000 + 20 кредитов × 100'); assert.equal(up.desc, 'Claude и самый большой дневной лимит');
  assert.ok(!('credits' in up) && !('credits' in mx)); assert.deepEqual(n.ultra, { on: true, maxOut: 6000 });
  const m = store.kv.get('models', []).find((x) => x.id === 'c'); assert.equal(m.weight, 500); assert.ok(!('credits' in m)); assert.equal(m.ultra, true);
  let x = get(u); assert.equal(x.ultra, undefined); assert.equal(x.ultraLog, undefined);
  assert.equal(x.msgPacks.length, 1); assert.equal(x.msgPacks[0].n, 750); assert.equal(x.msgPacks[0].left, 750); assert.equal(x.msgPacks[0].src, 'credits');
  const r = bill.reserveInfo(x); assert.equal(r.has, true); assert.equal(r.pct, 100); assert.equal(r.until, null, 'купленные кредиты не сгорали — запас без срока'); assert.equal(r.list[0].until, null);
  assert.equal(get(gift).ultra, undefined); assert.ok(!(get(gift).msgPacks || []).length);
  bill.init({ loadSettings: () => ({}), saveSettings() {} }); // повторный запуск ничего не удваивает
  x = get(u); assert.equal(x.msgPacks.length, 1); assert.equal(bill.cfg().plans.find((p) => p.id === 'ultra').msgs, 10000);
  bill.add(u.id, 'm', 10000); // лимит исчерпан — Claude идёт из запаса
  assert.equal(bill.charge(get(u), m, { burst: false }).ok, true); assert.equal(bill.packLeft(get(u)), 250);
});

test('старый счёт на Ultra-кредиты: создать нельзя; оплаченный выдаётся запасом, возврат его сжигает', async (t) => {
  const { bill, store, mk, get, pay } = await app(t);
  const u = mk(on('pro'));
  await assert.rejects(bill.create(get(u), 'credits', '', 'https://premier.test', '127.0.0.1', 'card', { qty: 10 }));
  const it = pay(u, { plan: 'credits', amount: 150, qty: 10 });
  let x = get(u); assert.equal(x.ultra, undefined, 'баланса кредитов больше нет');
  assert.equal(x.msgPacks.length, 1); assert.equal(x.msgPacks[0].left, 1000, '10 кредитов × 100'); assert.equal(bill.reserveInfo(x).until, null);
  bill.add(u.id, 'm', 300); assert.equal(bill.charge(get(u), HEAVY, { burst: false }).ok, true); assert.equal(bill.packLeft(get(u)), 997);
  bill.apply(store.payments.get(it.id), 'CHARGEBACKED');
  assert.equal(bill.packLeft(get(u)), 0, 'возврат платежа сжигает остаток'); assert.equal(bill.reserveInfo(get(u)).has, false);
});

test('Free доступен при 100%: запрос и раунды не трогают баланс, запас, бонусы, сбросы и возвраты', async (t) => {
  const free = { ...LIGHT, id: 'f', modelTier: 'free', weight: 50 };
  const { bill, store, mk, get } = await app(t, [free, HEAVY]);
  const u = mk();
  bill.add(u.id, 'm', 18);
  const q = bill.quotaOf(u);
  assert.deepEqual([q.pct, q.left, q.out, q.blocked], [100, 0, false, ['h']]);
  assert.equal(bill.charge(u, HEAVY).code, 'limit');
  assert.equal(bill.charge(u, { ...free, plans: ['pro'] }).code, 'model');
  const frozen = mk({ frozen: true });
  assert.equal(bill.charge(frozen, free).code, 'frozen');
  const until = Date.now() + DAY;
  const sources = [{}, { msgPacks: [{ id: 'p', n: 50, left: 50, until }] }, { refBonus: { n: 50, until } }, { resetBal: 1 }];
  for (const source of sources) {
    const user = mk(source);
    bill.add(user.id, 'm', 20);
    const before = get(user);
    const ch = bill.charge(user, free);
    assert.ok(ch.ok);
    assert.equal(ch.weight, 0);
    assert.equal(bill.chargeRound(user, ch), true);
    assert.equal(bill.chargedOf(ch), 0);
    assert.deepEqual(ch.receipts, []);
    assert.deepEqual(bill.settle(user, ch, { outcome: 'cancelled' }), { keep: 'none', capped: false, charged: 0 });
    assert.deepEqual(get(user), before);
    assert.equal(bill.used(user.id).m, 20);
  }
  assert.deepEqual(store.kv.keys('abortrefund:'), []);
  bill.saveCfg({ burst: 1 });
  const fresh = mk();
  assert.ok(bill.charge(fresh, free).ok);
  assert.equal(bill.used(fresh.id).m, 0);
  assert.equal(bill.charge(fresh, free).code, 'burst', 'защита от спама остаётся');
});
