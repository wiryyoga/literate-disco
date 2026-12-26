'use strict';

const store = require('./db');
const KEY = 'mig:resetLots';

// Старые счета могли не содержать размер сброса. Сохраняем только числовую
// историю настройки до того, как панель очистит старые записи аудита.
function migrate(msgs) {
  if (store.kv.get(KEY)) return;
  const rates = [];
  if (store.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='admin_audit'").get()) {
    const rows = store.db.prepare(`SELECT at, data FROM admin_audit
      WHERE method='POST' AND path='/api/admin/plans' AND status BETWEEN 200 AND 299 ORDER BY at, id`);
    for (const row of rows.iterate()) {
      let data;
      try { data = JSON.parse(row.data); } catch { continue; }
      const change = data?.diff?.find?.(d => d.p === 'plans.resetMsgs');
      const n = Number(change?.to ?? data?.body?.resetMsgs), prev = Number(change?.from);
      if (!Number.isSafeInteger(n) || n < 1 || n > 1e6) continue;
      if (!rates.length && Number.isSafeInteger(prev) && prev > 0) rates.push({ at: 0, n: prev });
      if (rates.at(-1)?.n !== n) rates.push({ at: row.at, n });
    }
  }
  store.kv.set(KEY, { msgs, rates });
}

function legacyMsgs(fallback, payment) {
  const saved = store.kv.get(KEY);
  const created = payment?.created;
  const at = (typeof created === 'number' ? created : Date.parse(created)) || payment?.paid;
  return saved?.rates?.findLast(r => r.at <= at)?.n || saved?.msgs || fallback();
}

// До первого движения только читаем покупки этого пользователя, не переписывая базу при старте.
function read(x, fallback) {
  if (x.resetLots?.length) return x.resetLots;
  let left = x.resetBal;
  if (!(left > 0)) return [];
  const lots = [];
  const payments = store.payments.byUid(x.id)
    .filter(p => p.plan === 'reset' && p.status === 'CONFIRMED' && !p.revoked)
    .sort((a, b) => (b.paid || b.created) - (a.paid || a.created));
  // При расходе по очереди на балансе остались последние покупки.
  for (const p of payments) {
    const n = Math.min(left, p.credited ?? ((p.qty || 1) - (p.usedNow ? 1 : 0)));
    if (n > 0) {
      lots.unshift({ id: p.id, n, msgs: p.resetMsgs || fallback(p) });
      left -= n;
    }
    if (!left) break;
  }
  if (left) lots.unshift({ n: left, msgs: fallback() });
  return lots;
}

function credit(x, payment, n, fallback) {
  x.resetLots = read(x, fallback);
  x.resetLots.push({ id: payment.id, n, msgs: payment.resetMsgs });
  x.resetBal = (x.resetBal || 0) + n;
}

// Обычно тратится самый старый сброс; «сейчас» и возврат привязаны к платежу.
function debit(x, n, id, fallback) {
  const lots = read(x, fallback);
  x.resetLots = lots;
  x.resetBal = (x.resetBal || 0) - n;
  let lot = (id && lots.find(p => p.id === id)) || lots[0];
  const msgs = lot?.msgs;
  while (n > 0 && lot) {
    const take = Math.min(n, lot.n);
    n -= take;
    lot.n -= take;
    if (!lot.n) lots.splice(lots.indexOf(lot), 1);
    lot = lots[0];
  }
  return msgs;
}

module.exports = { legacyMsgs, migrate, read, credit, debit };
