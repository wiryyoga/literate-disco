'use strict';

const store = require('./db');
const growth = require('./growth');

const enabled = process.env.PREMIER_WEEKLY_LIMITS === '1' && (process.env.PREMIER_COST_MODE || 'legacy') === 'legacy';
const defaults = { free: 225, pro: 1350, max: 4500, ultra: 45000, tester: 45000 };
const DAY = 86400000;
const midnight = day => Date.parse(day + 'T00:00:00+03:00');
function weekEnd(day) {
  const weekday = new Date(day).getUTCDay();
  return midnight(day) + (8 - (weekday || 7)) * DAY;
}

function defaultReferral() {
  const ref = growth.conf().ref;
  return ref.mode === 'legacy' ? 50 : ref.signupMsgs;
}

function config(c, fallbackPacks) {
  const w = c.weekly || {};
  return { enabled, limits: { ...defaults, ...w.limits }, ultraGift: w.ultraGift ?? 0,
    refBonus: w.refBonus ?? defaultReferral(),
    packs: w.packs || fallbackPacks.map(p => ({ ...p })) };
}

function settings(current, input) {
  const number = (n, min = 0) => {
    if (!Number.isSafeInteger(n) || n < min || n > 1e9) throw Error('Проверьте целые значения лимитов и цен');
    return n;
  };
  const limits = {};
  for (const id of Object.keys(defaults)) limits[id] = number(input.limits?.[id] ?? current.limits[id], 1);
  const packs = input.packs ?? current.packs;
  if (!Array.isArray(packs) || packs.length > 6 || new Set(packs.map(p => p.n)).size !== packs.length)
    throw Error('Укажите до шести разных размеров запаса');
  return { limits, ultraGift: number(input.ultraGift ?? current.ultraGift), refBonus: number(input.refBonus ?? current.refBonus),
    packs: packs.map(p => ({ n: number(p.n, 1), price: number(p.price, 1) })).sort((a, b) => a.n - b.n) };
}

function migrate(day) {
  if (!enabled || store.kv.get('mig:weeklyLimits')) return;
  store.tx(() => {
    if (store.kv.get('mig:weeklyLimits')) return;
    const key = 'usage:' + day;
    store.kv.set('weekly:before:' + day, store.kv.get(key, {}));
    store.kv.set(key, {});
    store.kv.set('mig:weeklyLimits', { day, at: Date.now() });
  });
}

// Refunds use the receipt date, even if a stream crosses the reset boundary.
const keyOf = (uid, day) => 'week:' + weekEnd(day) + ':' + uid;
const read = (uid, day) => store.kv.get(keyOf(uid, day), { m: 0, days: {}, gift: 0, referral: 0 });
function add(uid, day, n, source = 'm') {
  const row = read(uid, day);
  row[source] = Math.max(0, row[source] + n);
  // Keep older servers able to read receipts after rollback; only row.m limits usage.
  row.days ??= {};
  if (source === 'm') row.days[day] = Math.max(0, (row.days[day] || 0) + n);
  store.kv.set(keyOf(uid, day), row);
}

function quota(uid, day, limit, reset = 0) {
  return { weekly: true, used: Math.max(0, read(uid, day).m - reset), limit, ends: weekEnd(day) };
}
function left(q) { return Math.max(0, q.limit - q.used); }

// The membership and referral rules decide eligibility; only the message allowance renews.
function extras(u, plan, w, day, referralsOn) {
  const row = read(u.id, day);
  const gift = plan.id === 'ultra' ? w.ultraGift : 0;
  let referral = 0;
  if (referralsOn && w.refBonus) {
    if (store.db.prepare('SELECT 1 FROM referrals WHERE id = ?').get(u.id)) referral += w.refBonus;
    if (growth.conf().ref.mode === 'legacy' && u.refTiers?.includes(3)) referral += w.refBonus;
  }
  return { gift: Math.max(0, gift - row.gift), referral: Math.max(0, referral - row.referral) };
}

function error(day, paid) {
  const ends = weekEnd(day);
  const date = new Date(ends).toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow' });
  const error = `Не хватает лимита на этот запрос. Лимит обновится ${date} в 00:00 МСК.`;
  return { code: 'limit', weekly: true, ends,
    error: error + (paid ? ' Можно купить сброс или запас.' : ' Можно купить запас.') };
}

module.exports = { enabled, config, settings, weekEnd, migrate, read, add, quota, left, extras, error };
