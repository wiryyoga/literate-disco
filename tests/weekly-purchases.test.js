'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { copyApp, rm } = require('../test/helpers');

function app(t, enabled = true, seed) {
  const dir = copyApp(), prev = process.env.PREMIER_WEEKLY_LIMITS;
  process.env.PREMIER_WEEKLY_LIMITS = enabled ? '1' : '0';
  const bill = require(path.join(dir, 'billing')), store = require(path.join(dir, 'db'));
  if (prev === undefined) delete process.env.PREMIER_WEEKLY_LIMITS;
  else process.env.PREMIER_WEEKLY_LIMITS = prev;
  t.after(() => { bill.flush(); store.db.close(); rm(dir); });
  const create = (id, plan, extra) => store.users.put({ id, login: id, plan, until: Date.now() + 86400000, ...extra });
  const init = () => bill.init({ loadSettings: () => ({ platega: { merchant: 'test', secret: 'test' } }), saveSettings() {} });
  if (seed) seed({ store, bill, create });
  init();
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (_url, opt) => {
    sent.push(JSON.parse(opt.body).paymentDetails.amount);
    return Response.json({ transactionId: 'tx-' + sent.length, redirect: 'https://pay.example/' + sent.length });
  });
  const invoice = async (u, type, options) => {
    const r = await bill.create(u, type, '', 'https://example.org', '', 'card', options);
    const it = store.payments.get(r.order);
    assert.equal(sent.at(-1), it.amount);
    return it;
  };
  return { bill, store, create, init, invoice, get: store.users.get };
}

test('Недельные сбросы: цены, размеры, скидки, запрет покупки на Free', async t => {
  const { bill, create, invoice } = app(t);
  for (const [plan, price, amount] of [['pro', 250, 135], ['max', 500, 450], ['ultra', 1500, 4500]]) {
    const u = create(plan, plan), info = bill.summary(u).resets;
    assert.deepEqual([info.on, info.price, info.pct, info.amount], [true, price, 10, amount]);
    for (const [qty, pct] of [[1, 0], [5, 10], [10, 15], [25, 25]]) {
      const it = await invoice(u, 'reset', { qty });
      assert.equal(it.amount, Math.round(qty * price * (100 - pct) / 100));
      assert.equal(it.resetMsgs, amount);
    }
  }
  const free = create('free', 'free');
  assert.equal(bill.resetInfo(free).on, false);
  await assert.rejects(invoice(free, 'reset', { qty: 5 }), /платном тарифе/);
});

test('Сброс остаётся на балансе, если израсходована только четверть лимита', async t => {
  const { bill, create, invoice, get } = app(t);
  const u = create('u1', 'max');
  bill.add(u.id, 'm', 1125);
  const reset = await invoice(u, 'reset', { qty: 1 });
  assert.equal(bill.apply(reset, 'CONFIRMED').usedNow, false);
  assert.equal(get(u.id).resetBal, 1);
  assert.equal(bill.used(u.id).m, 1125);
});

test('Счёт и накопленные сбросы не переоцениваются: ручной, авто и «сейчас»', async t => {
  const { bill, store, create, invoice, get } = app(t);
  const u = create('u1', 'pro');
  const pro = await invoice(u, 'reset', { qty: 2 });
  store.users.update(u.id, x => { x.plan = 'max'; });
  bill.apply(pro, 'CONFIRMED');
  const max = await invoice(get(u.id), 'reset', { qty: 1 });
  bill.add(u.id, 'm', 4500);
  assert.equal(bill.apply(max, 'CONFIRMED').usedNow, true);
  assert.equal(bill.used(u.id).m, 4500 - 450);
  const pack = await invoice(get(u.id), 'reset', { qty: 5 });
  bill.apply(pack, 'CONFIRMED');
  bill.saveCfg({ weekly: { limits: { max: 6000 } } });
  const info = bill.resetInfo(get(u.id));
  assert.deepEqual([info.n, info.amount, info.nextAmount], [7, 600, 135]);
  for (const k of ['c', 's', 'i']) bill.add(u.id, k, 2);
  assert.equal(bill.useReset(u.id).left, 6);
  assert.deepEqual(bill.used(u.id), { m: 3915, c: 0, s: 0, i: 0 });
  bill.add(u.id, 'm', 2085);
  assert.equal(bill.autoReset(get(u.id), 136), false);
  assert.equal(bill.autoReset(get(u.id), 135), true);
  assert.equal(bill.used(u.id).m, 6000);
  assert.equal(bill.resetInfo(get(u.id)).nextAmount, 450);
  assert.equal(get(u.id).resetBal, 5);
  const more = await invoice(get(u.id), 'reset', { qty: 2 });
  bill.apply(more, 'CONFIRMED');
  bill.apply(store.payments.get(more.id), 'CHARGEBACKED');
  assert.equal(get(u.id).resetBal, 5);
  assert.equal(bill.resetInfo(get(u.id)).nextAmount, 450);
});

test('Переход: записанный размер, старый баланс без разбивки и неоплаченный счёт', t => {
  const { bill, store, init, get } = app(t, true, ({ store, bill, create }) => {
    store.kv.set('plans', { ...bill.cfg(), resetMsgs: 275 });
    create('old', 'max', { resetBal: 2 });
    store.payments.put({ id: 'paid', uid: 'old', plan: 'reset', status: 'CONFIRMED', qty: 1, resetMsgs: 320 });
    store.payments.put({ id: 'pending', uid: 'old', plan: 'reset', status: 'PENDING', qty: 1 });
  });
  bill.saveCfg({ resetMsgs: 700 });
  init();
  assert.equal(get('old').resetLots, undefined);
  assert.equal(bill.resetInfo(get('old')).nextAmount, 275);
  assert.equal(get('old').resetLots, undefined);
  bill.apply(store.payments.get('pending'), 'CONFIRMED');
  bill.add('old', 'm', 1100);
  for (const amount of [275, 320, 275]) {
    assert.equal(bill.resetInfo(get('old')).nextAmount, amount);
    const before = bill.used('old').m;
    assert.equal(bill.useReset('old').ok, true);
    assert.equal(bill.used('old').m, before - amount);
  }
  assert.equal(get('old').resetBal, 0);
});

test('Запас: ключ открытого предложения сохраняет прежнюю цену и количество', async t => {
  const { bill, create, invoice, get } = app(t);
  const u = create('u1', 'pro');
  assert.deepEqual(bill.reserveInfo(u).offers.map(p => [p.n, p.price]), [[1000, 190], [3000, 490], [10000, 1390]]);
  bill.saveCfg({ weekly: { packs: [{ n: 1200, price: 215 }] } });
  const old = bill.reserveInfo(u).offers[0];
  bill.saveCfg({ weekly: { packs: [{ n: 1200, price: 250 }] } });
  assert.deepEqual(bill.packQuote(1200), { n: 1200, price: 250 });
  const it = await invoice(u, 'pack', { pack: old.id });
  assert.equal(it.amount, 215);
  bill.saveCfg({ weekly: { packs: [] } });
  bill.apply(it, 'CONFIRMED');
  const reserve = bill.reserveInfo(get(u.id));
  assert.deepEqual([reserve.left, reserve.list[0].left], [1200, 1200]);
  assert.throws(() => bill.packQuote(1200), /Такого запаса нет/);
});

test('Признак выключен: прежние цены, размер при расходе, форма ответа', async t => {
  const { bill, create, invoice, get } = app(t, false);
  const u = create('u1', 'free');
  assert.deepEqual(bill.resetQuote(1), { qty: 1, unit: 200, full: 200, pct: 0, amount: 200 });
  const it = await invoice(u, 'reset', { qty: 2 });
  assert.equal(it.resetMsgs, 1000);
  bill.apply(it, 'CONFIRMED');
  bill.saveCfg({ resetMsgs: 100 });
  bill.add(u.id, 'm', 500);
  bill.useReset(u.id);
  assert.equal(bill.used(u.id).m, 400);
  assert.equal('amount' in bill.resetInfo(get(u.id)), false);
  assert.equal('n' in bill.reserveInfo(u).offers[0], false);
});

test('До перехода: размер фиксируется до перепроверки старого счёта у провайдера', async t => {
  const { bill, create, invoice } = app(t, false);
  const u = create('u1', 'pro');
  const old = await invoice(u, 'reset', { qty: 2 });
  bill.saveCfg({ resetMsgs: 300 });
  globalThis.fetch.mock.mockImplementationOnce(async () => Response.json({ status: 'PENDING' }));
  assert.equal((await invoice(u, 'reset', { qty: 2 })).id, old.id);
  globalThis.fetch.mock.mockImplementationOnce(async () => {
    bill.saveCfg({ resetMsgs: 400 });
    return Response.json({ status: 'CANCELED' });
  });
  const fresh = await invoice(u, 'reset', { qty: 2 });
  assert.notEqual(fresh.id, old.id);
  assert.equal(fresh.resetMsgs, 300);
  assert.equal(bill.resetMsgs(), 400);
});

test('Размер старых сбросов из истории панели: до изменения, после изменения и отложенная оплата', t => {
  const now = Date.now();
  const { bill, store, get } = app(t, true, ({ store, create }) => {
    const audit = require('../admin/audit').createAudit({ store });
    audit.log({ action: 'Изменены тарифы', path: '/api/admin/plans', method: 'POST',
      data: { diff: [{ p: 'plans.resetMsgs', from: '300', to: '500' }] } });
    store.db.exec('UPDATE admin_audit SET at=' + (now - 1000));
    create('archived', 'max', { resetBal: 2 });
    for (const [id, created] of [['first', now - 2000], ['second', now], ['later', now - 3000]])
      store.payments.put({ id, uid: 'archived', plan: 'reset', status: id === 'later' ? 'PENDING' : 'CONFIRMED', qty: 1, created });
  });
  store.db.exec('DELETE FROM admin_audit');
  bill.apply(store.payments.get('later'), 'CONFIRMED');
  bill.add('archived', 'm', 1100);
  for (const amount of [300, 500, 300]) {
    assert.equal(bill.resetInfo(get('archived')).nextAmount, amount);
    assert.ok(bill.useReset('archived').ok);
  }
  assert.equal(bill.used('archived').m, 0);
});
