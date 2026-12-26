'use strict';
// Кабинет разработчика без чисел лимита: /api/dev/state, /api/dev/usage и /api/dev/logs отдают только проценты дневного лимита
// (ни числа сообщений, ни веса моделей, ни Ultra-кредитов), клиент (RU и EN) показывает «Использовано N%»; стоимость запроса в «Моделях» не показывается.
// Запуск: node --test tests/dev-cabinet-limits.test.js
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { copyApp, rm } = require('../test/helpers');

const DAY = 864e5, root = path.resolve(__dirname, '..'), read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const MODELS = [
  { id: 'm1', name: 'Plain', slug: 'plain', modelId: 'p', baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'k', plans: ['free', 'pro', 'max', 'ultra'], weight: 2 },
  { id: 'mu', name: 'Claude Test', slug: 'claude-test', modelId: 'c', baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'k', ultra: true, plans: ['max'], weight: 50 },
];
// в ответах кабинета нет ни одного поля с числом сообщений, весом модели или кредитами
const noNumbers = (body, what) => assert.doesNotMatch(JSON.stringify(body), /"(weight|ultra_credits|credits|ctx_credits|used|limit|msgs|messages|cost|ultra_cap)":/, what);

async function app(t) {
  const dir = copyApp();
  const bill = require(path.join(dir, 'billing.js')), store = require(path.join(dir, 'db.js')), { createApi } = require(path.join(dir, 'api', 'index.js'));
  bill.init({ loadSettings: () => ({}), saveSettings() {} });
  bill.saveCfg({ plans: [{ id: 'ultra', msgs: 1000 }], ultra: { on: true } });
  store.kv.set('models', MODELS);
  t.after(() => { try { bill.flush(); } catch {} store.db.close(); rm(dir); });
  let n = 0, cur = null;
  const mk = (o = {}) => { n++; const id = 'u' + n; store.users.put({ id, login: 'user' + n, email: id + '@example.com', created: new Date().toISOString(), ...o, id }); return id; };
  const api = createApi({ telegramGate:{access:async()=>({ok:true})}, store, bill, loadModels: () => store.kv.get('models', []), loadSettings: () => ({ defaultModel: 'm1' }), monitor: { error() {}, isBug: () => false }, clientIp: () => '127.0.0.1', currentUser: () => cur && store.users.get(cur), json: (res, code, data) => { res.code = code; res.body = data; }, origin: () => 'http://x', languageOf: () => 'ru', readBody: async () => ({}) });
  const get = async (uid, p) => {
    cur = uid; const res = {}, url = new URL('http://x' + p);
    await api.handle({ method: 'GET', headers: {} }, res, url); assert.equal(res.code, 200, JSON.stringify(res.body));
    return res.body;
  };
  return { bill, store, api, mk, get };
}

test('/api/dev/state: у модели — cost_pct и признак ultra, без веса и кредитов; Ultra-модель — только на своём тарифе', async (t) => {
  const { mk, get } = await app(t);
  const on = await get(mk({ plan: 'ultra', until: Date.now() + 10 * DAY }), '/api/dev/state');
  const claude = on.models.find((m) => m.id === 'claude-test'), plain = on.models.find((m) => m.id === 'plain');
  assert.equal(claude.ultra, true); assert.equal(claude.available, true); assert.equal(claude.cost_pct, 16.7, 'вес 50 от базового лимита Pro (300) — одинаково для всех тарифов');
  assert.equal(plain.ultra, false); assert.equal(plain.cost_pct, 0.7);
  for (const m of on.models) for (const k of ['weight', 'ultra_credits', 'credits']) assert.equal(k in m, false, m.id + ': ' + k);
  assert.equal('credits' in on, false, 'блока кредитов в состоянии кабинета больше нет');
  assert.deepEqual(on.ultra, { on: true });
  const free = await get(mk(), '/api/dev/state');
  const c2 = free.models.find((m) => m.id === 'claude-test');
  assert.equal(c2.available, false); assert.equal(c2.ultra, true); assert.equal(c2.plan_hint, 'Ultra', 'Ultra-модель — только на Ultra, даже если у модели сохранён «Max»');
  assert.equal(free.models.find((m) => m.id === 'plain').cost_pct, 0.7, 'та же модель на Free — та же доля, что и на платных тарифах');
  noNumbers(on, 'Ultra'); noNumbers(free, 'Free');
});

test('/api/dev/state: расход — { pct, left, state, unlimited, resets_at }; жёлтый с 80 %, красный на 100 %; тариф без лимита', async (t) => {
  const { bill, mk, get } = await app(t);
  const uid = mk({ plan: 'pro', until: Date.now() + DAY });
  let st = await get(uid, '/api/dev/state');
  assert.deepEqual(Object.keys(st.usage).sort(), ['left', 'pct', 'resets_at', 'state', 'unlimited']);
  assert.deepEqual([st.usage.pct, st.usage.left, st.usage.state, st.usage.unlimited], [0, 100, 'ok', false]);
  assert.equal(st.usage.resets_at, bill.resetsAt());
  bill.add(uid, 'm', 30); // Pro — 300 в день
  st = await get(uid, '/api/dev/state'); assert.deepEqual([st.usage.pct, st.usage.left, st.usage.state], [10, 90, 'ok']);
  bill.add(uid, 'm', 210);
  st = await get(uid, '/api/dev/state'); assert.deepEqual([st.usage.pct, st.usage.left, st.usage.state], [80, 20, 'warn']);
  bill.add(uid, 'm', 60);
  st = await get(uid, '/api/dev/state'); assert.deepEqual([st.usage.pct, st.usage.left, st.usage.state], [100, 0, 'full']);
  noNumbers(st, 'Pro');
  // тариф без дневного лимита: ползунка нет, доли за запрос тоже
  bill.saveCfg({ plans: [{ id: 'max', msgs: null }] });
  const max = await get(mk({ plan: 'max', until: Date.now() + DAY }), '/api/dev/state');
  assert.equal(max.usage.unlimited, true); assert.equal(max.models.find((m) => m.id === 'plain').cost_pct, null);
  noNumbers(max, 'Max');
});

test('/api/dev/usage и /api/dev/logs: расход по дням, моделям и запросам — в процентах дневного лимита', async (t) => {
  const { bill, api, mk, get } = await app(t);
  const uid = mk({ plan: 'pro', until: Date.now() + DAY });
  api.usage.log({ uid, model: 'plain', proto: 'chat', status: 200, cost: 2 });
  api.usage.log({ uid, model: 'plain', proto: 'chat', status: 200, cost: 4 });
  api.usage.log({ uid, model: 'plain', proto: 'chat', status: 502, cost: 0, err: 'boom' });
  const u = await get(uid, '/api/dev/usage?days=7');
  assert.deepEqual(Object.keys(u).sort(), ['by_client', 'by_model', 'days']);
  const day = u.days[u.days.length - 1];
  assert.deepEqual([day.requests, day.pct, day.errors], [3, 2, 1], '6 из 300 в день — 2 %');
  assert.equal(u.days[0].pct, 0);
  assert.deepEqual([u.by_model[0].model, u.by_model[0].name, u.by_model[0].requests, u.by_model[0].pct], ['plain', 'Plain', 3, 2]);
  const l = await get(uid, '/api/dev/logs');
  assert.deepEqual(l.items.map((x) => x.cost_pct), [0, 1.3, 0.7], 'последние запросы — сверху; возвращённый запрос — 0');
  noNumbers(u, 'usage'); noNumbers(l, 'logs');
  // тариф без дневного лимита: процентов нет
  bill.saveCfg({ plans: [{ id: 'max', msgs: null }] });
  const um = mk({ plan: 'max', until: Date.now() + DAY });
  api.usage.log({ uid: um, model: 'plain', proto: 'chat', status: 200, cost: 2 });
  const lm = await get(um, '/api/dev/logs');
  assert.equal(lm.items[0].cost_pct, null); noNumbers(lm, 'logs без лимита');
});

test('клиент кабинета (RU и EN): проценты дневного лимита вместо сообщений, кредитов нет', () => {
  const js = read('public/developers.js');
  assert.doesNotThrow(() => new vm.Script(js));
  const dict = (lang) => { const m = new RegExp('D\\.' + lang + ' = \\{([\\s\\S]*?)\\n\\};').exec(js); assert.ok(m, lang); return m[1]; };
  for (const lang of ['ru', 'en']) {
    const d = dict(lang);
    for (const k of ['usage_used', 'usage_left', 'usage_resets', 'usage_unlimited', 'm_limit', 'f_ultra_l', 'ultra_off', 'avail_on', 'f_req_cap']) assert.match(d, new RegExp('\\b' + k + ':'), lang + ': ' + k);
    for (const k of ['ultra_badge', 'msgs', 'cost_msg', 'cost_credits', 'credits_n', 'ultra_ctx', 'cr_t', 'cr_topup', 'pg_cost_credits', 'f_ultra_cap', 'cap_ultra_chip', 'cost_cr', 'm_messages', 'usage_of']) assert.doesNotMatch(d, new RegExp('\\b' + k + ':'), lang + ': ' + k);
  }
  const ru = dict('ru'), en = dict('en');
  assert.match(ru, /Использовано \{n\}%/); assert.match(ru, /Обновится в 00:00 МСК/); assert.doesNotMatch(ru, /\bcost_pct_u:/); assert.doesNotMatch(ru, /\bpg_cost:/);
  assert.match(en, /\{n\}% used/); assert.match(en, /Resets at 00:00 Moscow time/); assert.doesNotMatch(en, /\bcost_pct_u:/); assert.doesNotMatch(en, /\bpg_cost:/);
  assert.doesNotMatch(ru, /кредит|сообщени[ейя] за запрос|сообщений в день|дневной лимит сообщений|вес модели/i);
  assert.doesNotMatch(en, /credit|messages? per request|daily message|model’s weight/i);
  for (const s of ['.weight', 'ultra_credits', 'ultra_cap', 'st.credits', 'creditsBlock', '/chat?ultra=1', 'u.used', 'u.limit']) assert.ok(!js.includes(s), 'в скрипте кабинета не осталось: ' + s);
  for (const s of ['m.cost_pct', 'l.cost_pct', "u.state === 'full' ? 'bad' : u.state === 'warn' ? 'warn' : ''", "id: 'pct'", 'st.ultra.on === false']) assert.ok(js.includes(s), s);
  // ползунок: цвета предупреждения и исчерпанного лимита — в стилях, которые грузит страница
  assert.match(read('public/core/core-dev.css'), /\.meter\.warn i\{[^}]*\}\.meter\.bad i\{/);
  // старый английский кабинет зеркалит то же
  const enJs = read('public/en/developers.js');
  assert.doesNotThrow(() => new vm.Script(enJs));
  assert.match(enJs, /% used · resets at 00:00 Moscow time/); assert.doesNotMatch(enJs, /model-cost/);
  assert.doesNotMatch(enJs, /ultra_credits|\.weight|credits?\b|messages today|\/api\/billing/);
  assert.doesNotMatch(read('public/developers.css'), /\.cred\b/, 'стилей баланса кредитов больше нет');
});

test('кабинет: версии изменённых файлов подняты (RU и EN)', () => {
  assert.match(read('public/developers.html'), /\/developers\.js\?v=2026122031"/);
  const en = read('public/en/developers.html');
  assert.match(en, /\/en\/developers\.js\?v=2026122031"/); assert.match(en, /\/developers\.css\?v=2026122021"/);
  assert.doesNotMatch(en, /credit|messages/i);
});

test('трафик: сутки по Москве, часы, дни подписки и разбивки одного пользователя', async (t) => {
  const { bill, api, mk, get } = await app(t);
  const start = Date.parse('2026-12-16T21:00:00Z'), hour = 3600000;
  t.mock.timers.enable({ apis: ['Date'], now: start + 3 * hour });
  const uid = mk({ created: new Date(start - 4 * DAY).toISOString(), plan: 'pro', until: start + DAY });
  const other = mk();
  bill.ent.ins({ uid, kind: 'plan', src: 'first', plan: 'pro', starts: start - 3 * DAY + hour, ends: start - DAY - hour });
  bill.ent.ins({ uid, kind: 'bonus', src: 'renewal', plan: 'pro', starts: start - DAY - hour, ends: start - DAY });
  bill.ent.ins({ uid, kind: 'bonus', src: 'second', plan: 'pro', starts: start, ends: start + DAY });
  bill.ent.ins({ uid, kind: 'plan', src: 'returned', plan: 'pro', starts: start - DAY, ends: start });
  bill.ent.revokeUnits('returned', 'plan', start);
  bill.ent.ins({ uid: other, kind: 'plan', src: 'private', plan: 'pro', starts: start - 10 * DAY, ends: start + DAY });
  const log = (at, model, fields) => api.usage.log({ uid, at, client: model, model, status: 200, cost: 3, in_tok: 12, out_tok: 8, ...fields });
  log(start - 7 * DAY, 'old');
  log(start - 1, 'yesterday');
  log(start, 'today');
  log(start + hour - 1, 'today');
  log(start + hour, 'today', { status: 429, cost: 0, in_tok: 0, out_tok: 0 });
  log(start + 2 * hour, 'private', { uid: other });
  const week = await get(uid, '/api/dev/usage?days=7');
  assert.deepEqual(week.days.map(d => d.requests), [0, 0, 0, 0, 0, 1, 3]);
  assert.deepEqual(week.days.filter(d => d.full_plan_day).map(d => d.day), ['2026-12-15']);
  assert.equal(week.days.filter(d => d.before_signup).length, 2);
  assert.deepEqual(week.by_model.map(m => m.model), ['today', 'yesterday']);
  const day = await get(uid, '/api/dev/usage?days=1');
  assert.deepEqual(day.hours.map(h => [h.hour, h.requests, h.pct, h.errors]), [[0, 2, 2, 0], [1, 1, 0, 1], [2, 0, 0, 0], [3, 0, 0, 0]]);
  assert.deepEqual([day.days[0].day, day.days[0].in_tok, day.days[0].out_tok], ['2026-12-17', 24, 16]);
  assert.deepEqual(day.by_client.map(c => c.client), ['today']);
  assert.deepEqual(day.by_model.map(m => m.requests), [3]);
  noNumbers(day, 'hours');
  const firstDay = await get(mk({ created: new Date(start + 2 * hour).toISOString() }), '/api/dev/usage?days=1');
  assert.deepEqual(firstDay.hours.map(h => h.before_signup), [true, true, false, false]);
  assert.ok(firstDay.hours.every(h => !h.requests));
  const previous = await get(uid, '/api/dev/usage?days=1&offset=1');
  assert.equal(previous.hours.length, 24);
  assert.equal(previous.hours[23].requests, 1);
  assert.deepEqual(previous.by_client.map(c => c.client), ['yesterday']);
  assert.deepEqual(previous.by_model.map(m => m.model), ['yesterday']);
  assert.equal((await get(uid, '/api/dev/usage?days=1&offset=999')).days[0].day, '2026-11-17');
  const month = await get(uid, '/api/dev/usage?days=30');
  assert.equal(month.days.length, 30);
  assert.equal(month.days.reduce((n, d) => n + d.requests, 0), 5);
});
