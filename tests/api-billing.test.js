'use strict';
// Биллинг и безопасность API: node --test tests/api-billing.test.js (Node.js 22.13+, без npm-зависимостей).
// Часть 1 — функции billing.js и api/keys.js напрямую; часть 2 — настоящий сервер и поддельный провайдер (как в tests/api.test.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const { copyApp, rm } = require('../test/helpers');

const DAY = 864e5, delay = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const mskDay = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
const ULTRA = { id: 'claude', name: 'Claude', ultra: true, plans: ['ultra'], weight: 40 };
const PLAIN = { id: 'plain', name: 'Plain', plans: ['free', 'pro', 'max', 'ultra'], weight: 1 };

/* ---------- часть 1: billing.js ---------- */
async function app(t, cfg = { plans: [{ id: 'ultra', msgs: 100 }], ultra: { on: true } }) {
  const dir = copyApp();
  const bill = require(path.join(dir, 'billing.js')), store = require(path.join(dir, 'db.js'));
  bill.init({ loadSettings: () => ({}), saveSettings() {} });
  t.after(() => { try { bill.flush(); } catch {} store.db.close(); rm(dir); });
  bill.saveCfg(cfg);
  let n = 0;
  const mk = (o = {}) => { n++; const id = 'u' + n + Math.random().toString(16).slice(2, 6); store.users.put({ id, login: 'user' + n + '_' + id, email: id + '@example.com', created: new Date().toISOString(), ...o, id }); return store.users.get(id); };
  const get = (u) => store.users.get(u.id);
  return { bill, store, mk, get, dir };
}
const ultraUser = (o = {}) => ({ plan: 'ultra', until: Date.now() + 10 * DAY, ...o });

test('bonus race: stale snapshots of one user give exactly one bonus; refund restores only what was taken', async (t) => {
  const { bill, store, mk, get } = await app(t);
  const u = mk({ refBonus: { n: 1, until: Date.now() + DAY } });
  bill.add(u.id, 'm', 100000); // дневной лимит исчерпан — дальше только бонус
  const stale = get(u); // «снимок» пользователя, как в шлюзе, где он читается до тела запроса
  const results = Array.from({ length: 6 }, () => bill.charge(stale, PLAIN, { burst: false, api: true }));
  const ok = results.filter((r) => r.ok);
  assert.equal(ok.length, 1, 'бонус достаётся ровно одному запросу');
  assert.equal(ok[0].bonus, true); assert.equal(ok[0].bonusTaken, 1);
  assert.equal(get(u).refBonus.n, 0, 'остаток бонуса не ушёл в минус');
  assert.ok(results.filter((r) => !r.ok).every((r) => r.code === 'limit'));
  bill.refund(get(u), ok[0]); bill.refund(get(u), ok[0]); // повторный возврат ничего не добавляет
  assert.equal(get(u).refBonus.n, 1, 'вернули ровно списанное');

  // возврат запроса, который бонус не тратил (списан из пакета), бонус не увеличивает
  store.users.update(u.id, (x) => { x.refBonus = { n: 1, until: Date.now() + DAY }; x.msgPacks = [{ id: 'p1', n: 10, left: 10, until: Date.now() + DAY }]; });
  const viaPack = bill.charge(get(u), PLAIN, { burst: false });
  assert.ok(viaPack.ok && !viaPack.bonus && viaPack.pack, 'пакет тратится раньше бонуса');
  bill.refund(get(u), viaPack);
  assert.equal(get(u).refBonus.n, 1); assert.equal(get(u).msgPacks[0].left, 10);
});

test('Ultra model is charged like any other: the daily limit by its weight, refund restores it, no credit fields or functions', async (t) => {
  const { bill, store, mk, get } = await app(t);
  store.kv.set('models', [PLAIN, ULTRA]);
  const u = mk(ultraUser()); // Ultra в этом тесте — 100 в день
  const ch = bill.charge(u, ULTRA, { burst: false, api: true });
  assert.equal(ch.ok, true); assert.equal(ch.weight, 40);
  for (const k of ['ultra', 'credits', 'cost', 'took']) assert.equal(k in ch, false, 'в результате списания нет поля ' + k);
  assert.equal(bill.used(u.id).m, 40, 'списан вес модели из дневного лимита'); assert.equal(bill.chargedOf(ch), 40);
  assert.deepEqual([bill.quotaOf(get(u)).pct, bill.costPct(get(u), 40), bill.pctOf(get(u), 40), bill.pctOf(get(u), 0)], [40, 13.3, 40, 0], 'cost_pct — единая база Pro (300); pctOf — своя доля дневного лимита');
  bill.refund(get(u), ch); bill.refund(get(u), ch);
  assert.equal(bill.used(u.id).m, 0, 'возврат — ровно списанное, повторный ничего не добавляет');
  // без тарифа с Ultra-моделями и при выключенных Ultra-моделях — отказ с кодом model, лимит не тронут
  const pro = mk({ plan: 'pro', until: Date.now() + DAY });
  assert.equal(bill.charge(pro, ULTRA, { burst: false, api: true }).code, 'model'); assert.equal(bill.used(pro.id).m, 0);
  bill.saveCfg({ ultra: { on: false } });
  const off = bill.charge(get(u), ULTRA, { burst: false, api: true });
  assert.deepEqual([off.code, off.error], ['model', 'Модель временно отключена']); assert.equal(bill.used(u.id).m, 0);
  for (const f of ['ultraCost', 'ultraInfo', 'ultraTopUp', 'estimateTokens', 'ultraHistory', 'ultraAdjust', 'ultraStats', 'ultraGrant']) assert.equal(typeof bill[f], 'undefined', f);
  assert.deepEqual(Object.keys(bill.ultraCfg()).sort(), ['maxOut', 'on']);
});

test('limit refusal: code "limit", heavy when a lighter model still fits; the texts carry no numbers', async (t) => {
  const { bill, store, mk, get } = await app(t);
  store.kv.set('models', [PLAIN, ULTRA]);
  const u = mk(ultraUser());
  for (let i = 0; i < 2; i++) assert.equal(bill.charge(get(u), ULTRA, { burst: false, api: true }).ok, true);
  const heavy = bill.charge(get(u), ULTRA, { burst: false, api: true }); // осталось 20 из 100: Ultra (40) не проходит, обычная (1) — да
  assert.deepEqual([heavy.code, heavy.heavy], ['limit', true]); assert.doesNotMatch(heavy.error, /\d|сообщени/);
  assert.equal(bill.used(u.id).m, 80, 'отказ ничего не списал');
  bill.add(u.id, 'm', 20);
  const out = bill.charge(get(u), PLAIN, { burst: false, api: true });
  assert.equal(out.code, 'limit'); assert.ok(!out.heavy); assert.doesNotMatch(out.error, /\d|сообщени/);
  assert.equal(bill.quotaOf(get(u)).state, 'full');
});

test('abort refunds: at most 20 per user per MSK day', async (t) => {
  const { bill, store } = await app(t);
  for (let i = 0; i < bill.ABORT_REFUNDS; i++) assert.equal(bill.takeAbortRefund('a'), true);
  assert.equal(bill.ABORT_REFUNDS, 20);
  assert.equal(bill.takeAbortRefund('a'), false, '21-й возврат отклонён');
  assert.equal(bill.takeAbortRefund('b'), true, 'у другого пользователя свой счётчик');
  store.kv.set('abortrefund:2000-01-01', { a: 99 });
  store.kv.del('abortrefund:' + mskDay()); // «новые сутки»: старые счётчики удаляются, у a снова 20
  assert.equal(bill.takeAbortRefund('a'), true);
  assert.deepEqual(store.kv.keys('abortrefund:'), ['abortrefund:' + mskDay()]);
});

/* ---------- ключи: api/keys.js ---------- */
function keysStore() {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE users (id TEXT PRIMARY KEY); CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT, at INTEGER); INSERT INTO users VALUES (\'u1\');');
  return { db, tx: (fn) => fn() };
}

test('per-key limits: old keys keep Ultra access, new and connect-flow keys do not; the request cap is validated; the removed credit cap is ignored', async () => {
  const { createKeys } = require('../api/keys'), { createConnect } = require('../api/connect');
  const store = keysStore();
  // база до появления лимитов ключа: таблица без этих колонок и уже выданный ключ
  store.db.exec(`CREATE TABLE api_tokens (id TEXT PRIMARY KEY, uid TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, hash TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL, hint TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER, last_used INTEGER, last_ip TEXT, last_client TEXT, models TEXT, ips TEXT);
    INSERT INTO api_tokens (id, uid, hash, name, hint, created) VALUES ('old1', 'u1', 'h1', 'Old', 'prm_abc…wxyz', 1);`);
  const keys = createKeys(store);
  const old = keys.get('u1', 'old1');
  assert.equal(old.allow_ultra, true, 'существующий ключ сохраняет доступ к Ultra'); assert.equal(old.req_cap, null); assert.equal('ultra_cap' in old, false);

  const fresh = keys.create('u1', { name: 'New' });
  assert.equal(fresh.item.allow_ultra, false, 'новый ключ — без Ultra');
  assert.equal(keys.verify(fresh.key, '127.0.0.1').key.allow_ultra, false);
  const on = keys.create('u1', { name: 'Ultra', allow_ultra: true, req_cap: 50, ultra_cap: 20 });
  assert.deepEqual([on.item.allow_ultra, on.item.req_cap], [true, 50]); assert.equal('ultra_cap' in on.item, false, 'предел кредитов не принимается и не отдаётся');

  const upd = keys.update('u1', on.item.id, { allow_ultra: false, req_cap: null });
  assert.deepEqual([upd.allow_ultra, upd.req_cap], [false, null]);
  assert.equal(keys.update('u1', on.item.id, { req_cap: 7 }).req_cap, 7);
  assert.equal(keys.update('u1', on.item.id, { name: 'Renamed' }).req_cap, 7, 'правка других полей лимит не трогает');
  for (const bad of [{ req_cap: 0 }, { req_cap: 1.5 }, { req_cap: -1 }, { req_cap: 'ten' }, { req_cap: 2e6 }, { allow_ultra: 'yes' }]) assert.throws(() => keys.update('u1', on.item.id, bad), (e) => e.status === 400, JSON.stringify(bad));
  assert.doesNotThrow(() => keys.update('u1', on.item.id, { ultra_cap: 'ten' }), 'поле удалённого предела не проверяется');

  // ключ из «подключения одной командой»
  const connect = createConnect({ keys, pickModels: () => ({ model: 'm', fast: 'm' }) });
  const s = connect.start({ client: 'codex', os: 'linux', host: 'h' }, '127.0.0.1');
  const r = connect.decide(s.code, { id: 'u1' }, 'approve');
  assert.equal(keys.get('u1', r.item.id).allow_ultra, false, 'ключ подключения без Ultra');
  assert.equal(connect.info(s.code), null);
});

test('a database from the credit era (ultra_cap and credits columns) keeps working: the columns are neither read nor written', () => {
  const { createKeys } = require('../api/keys'), { createUsage } = require('../api/usage');
  const store = keysStore();
  store.db.exec(`CREATE TABLE api_tokens (id TEXT PRIMARY KEY, uid TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, hash TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL, hint TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER, last_used INTEGER, last_ip TEXT, last_client TEXT, models TEXT, ips TEXT,
    allow_ultra INTEGER NOT NULL DEFAULT 1, req_cap INTEGER, ultra_cap INTEGER);
    INSERT INTO api_tokens (id, uid, hash, name, hint, created, allow_ultra, req_cap, ultra_cap) VALUES ('old1', 'u1', 'h1', 'Old', 'prm_abc…wxyz', 1, 1, 9, 5);
    CREATE TABLE api_log (id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, key_id TEXT, at INTEGER NOT NULL,
    model TEXT, proto TEXT, client TEXT, stream INTEGER, status INTEGER, ms INTEGER, ttft INTEGER, in_tok INTEGER, out_tok INTEGER, cost REAL, err TEXT, credits REAL);
    CREATE TABLE api_key_spend (key_id TEXT NOT NULL, day TEXT NOT NULL, requests INTEGER NOT NULL DEFAULT 0, credits REAL NOT NULL DEFAULT 0, PRIMARY KEY (key_id, day));`);
  const keys = createKeys(store), usage = createUsage(store);
  assert.deepEqual([keys.get('u1', 'old1').allow_ultra, keys.get('u1', 'old1').req_cap], [true, 9]); assert.equal('ultra_cap' in keys.get('u1', 'old1'), false);
  const k = keys.create('u1', { name: 'New', req_cap: 3 });
  assert.equal(keys.update('u1', k.item.id, { req_cap: 4 }).req_cap, 4);
  usage.spend('old1', 1); usage.spend('old1', 1); usage.spend('old1', -1);
  assert.deepEqual(usage.keyToday('old1'), { requests: 1 });
  usage.log({ uid: 'u1', key_id: 'old1', model: 'm', proto: 'chat', status: 200, cost: 2 });
  assert.equal(usage.lost, 0); assert.equal(usage.list('u1').items[0].cost, 2); assert.equal('credits' in usage.list('u1').items[0], false);
  assert.deepEqual(store.db.prepare('SELECT credits FROM api_key_spend').all().map((r) => r.credits), [0], 'старый столбец остаётся нетронутым');
});

test('connect codes: per-user limit on wrong codes', () => {
  const { createConnect } = require('../api/connect');
  const c = createConnect({ keys: {}, pickModels: () => ({}) });
  for (let i = 0; i < 10; i++) { assert.doesNotThrow(() => c.guard('u1')); c.miss('u1'); }
  assert.throws(() => c.guard('u1'), (e) => e.status === 429);
  assert.doesNotThrow(() => c.guard('u2'));
});

/* ---------- часть 2: сервер + поддельный провайдер ---------- */
function createProvider() {
  const state = { calls: 0, hung: 0, bodies: [] };
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      let body = {}; try { body = JSON.parse(raw || '{}'); } catch {}
      state.calls++; state.bodies.push(body);
      const last = (body.messages || [])[(body.messages || []).length - 1] || {};
      const text = typeof last.content === 'string' ? last.content : JSON.stringify(last.content || '');
      if (/HANG/.test(text)) { state.hung++; res.on('close', () => { state.hung--; }); return; } // ни заголовков, ни токенов — клиент уходит до первого токена
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const send = (o) => res.write('data: ' + JSON.stringify(o) + '\n\n');
      send({ id: 'g', object: 'chat.completion.chunk', created: 1, model: 'fake', choices: [{ index: 0, delta: { role: 'assistant', content: 'ok' }, finish_reason: null }] });
      send({ id: 'g', object: 'chat.completion.chunk', created: 1, model: 'fake', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
      send({ id: 'g', object: 'chat.completion.chunk', choices: [], usage: { prompt_tokens: Math.round((raw || '').length / 3.5), completion_tokens: 2 } });
      res.write('data: [DONE]\n\n'); res.end();
    });
  });
  return { state, listen: () => new Promise((r) => srv.listen(0, '127.0.0.1', () => r('http://127.0.0.1:' + srv.address().port))), close: () => new Promise((r) => { srv.closeAllConnections(); srv.close(r); }) };
}

test('API billing end to end: Ultra by weight, limit refusals without numbers, per-key limits, aborts, bonus race, lockout, connect codes', { timeout: 180000 }, async (t) => {
  const root = path.resolve(__dirname, '..'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'premier-apibill-'));
  const fake = createProvider(), fakeUrl = await fake.listen();
  let child, store, logs = '';
  t.after(async () => {
    if (child && child.exitCode === null) { child.kill('SIGTERM'); await Promise.race([new Promise((r) => child.once('exit', r)), delay(6000)]); if (child.exitCode === null) child.kill('SIGKILL'); }
    if (store) store.db.close();
    await fake.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  fs.cpSync(root, dir, { recursive: true, filter: (src) => {
    const rel = path.relative(root, src), top = rel.split(path.sep)[0];
    return !rel || ['public', 'locales', 'desktop', 'api', 'admin'].includes(top) || (!rel.includes(path.sep) && !top.startsWith('.') && /\.(js|json)$/.test(top));
  } });
  store = require(path.join(dir, 'db.js'));
  const bill = require(path.join(dir, 'billing.js'));
  bill.init({ loadSettings: () => ({}), saveSettings() {} });
  bill.saveCfg({ plans: [{ id: 'ultra', msgs: 100 }], ultra: { on: true, maxOut: 8000 } }); // Ultra — 100 в день: обычная модель (вес 1) — 1 % лимита, Ultra-модель (вес 40) — 40 %
  const sessions = new Map();
  const user = (id, o = {}) => {
    store.users.put({ id, login: id, email: id + '@example.invalid', plan: 'free', created: new Date().toISOString(), ...o });
    const token = crypto.randomBytes(32).toString('hex'); store.sessions.put(sha(token), id, Date.now() + 3600e3); sessions.set(id, token);
  };
  const ultra = (id) => user(id, { plan: 'ultra', until: Date.now() + 10 * DAY });
  const prov = { baseUrl: fakeUrl + '/v1', apiKey: 'sk-fake' };
  store.kv.set('models', [
    { id: 'm1', name: 'Test Model', modelId: 'fake-1', ...prov, plans: ['free', 'pro', 'max', 'ultra'], weight: 1 },
    { id: 'mu', name: 'Ultra Model', modelId: 'fake-u', ...prov, ultra: true, plans: ['ultra'], weight: 40 },
  ]);
  store.kv.set('settings', { defaultModel: 'm1' });

  const reservation = net.createServer(); await new Promise((r) => reservation.listen(0, '127.0.0.1', r));
  const port = reservation.address().port; await new Promise((r) => reservation.close(r));
  const base = 'http://127.0.0.1:' + port;
  child = spawn(process.execPath, ['--require',require.resolve('./fixtures/verified-telegram.cjs'),'server.js'], { cwd: dir, env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), ADMIN_PASSWORD: crypto.randomBytes(24).toString('base64url'), PUBLIC_URL: base, API_BASE_URL: base, CODE_RUNNER: 'off', API_RPM: '1000', API_CONCURRENCY: '50' }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; i < 100; i++) { if (child.exitCode !== null) throw new Error('server did not start: ' + logs); try { if ((await fetch(base + '/healthz')).ok) break; } catch {} await delay(100); }

  const dev = async (p, { uid, body, method } = {}) => {
    const r = await fetch(base + p, { method: method || (body === undefined ? 'GET' : 'POST'), headers: { Cookie: 'premier_session=' + sessions.get(uid), 'Content-Type': 'application/json', Origin: base }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: r.status, data: await r.json() };
  };
  const mkKey = async (uid, body = {}) => { const r = await dev('/api/dev/keys', { uid, body: { name: 'k', ...body } }); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data; };
  const chat = (key, model, content, extra = {}, signal) => fetch(base + '/v1/chat/completions', { method: 'POST', signal, headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify({ model, messages: [{ role: 'user', content }], max_tokens: 50, ...extra }) });
  const state = async (uid) => (await dev('/api/dev/state', { uid })).data;
  const pct = async (uid) => (await state(uid)).usage.pct; // расход кабинет отдаёт только в процентах дневного лимита
  // в ответах кабинета нет полей с числом сообщений, весом модели или кредитами
  const NUMS = /"(weight|ultra_credits|credits|ctx_credits|used|limit|msgs|messages|cost|ultra_cap)":/;
  // в тексте отказа нет ни размера лимита, ни веса модели, ни слова «сообщения»: цифры — только время обновления и адрес сайта
  const noNumbers = (msg) => { assert.doesNotMatch(msg, /сообщени|messages?\b|кредит|credit|тарифе/i, msg); assert.doesNotMatch(msg.split(base).join('').replace(/00:00/g, '').replace(/через (\d+ ч )?\d+ мин/, ''), /\d/, msg); };
  const row = (uid) => store.db.prepare('SELECT * FROM api_log WHERE uid = ? ORDER BY id DESC LIMIT 1').get(uid);
  const rows = (uid) => store.db.prepare('SELECT count(*) n FROM api_log WHERE uid = ?').get(uid).n;
  const waitFor = async (fn, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await delay(50); } return false; };

  await t.test('per-key allow_ultra: new keys have no Ultra access, enabling and disabling takes effect at once', async () => {
    ultra('ua');
    const k = await mkKey('ua');
    assert.equal(k.item.allow_ultra, false);
    let r = await chat(k.key, 'ultra-model', 'hi');
    assert.equal(r.status, 403); const m = (await r.json()).error.message; assert.match(m, /not allowed to use this restricted model/); assert.doesNotMatch(m, /credit/i);
    assert.equal(await pct('ua'), 0, 'ничего не списано');
    assert.equal((await chat(k.key, 'test-model', 'hi')).status, 200, 'обычные модели работают');
    assert.equal((await dev('/api/dev/keys/' + k.item.id, { uid: 'ua', method: 'PATCH', body: { allow_ultra: true } })).data.item.allow_ultra, true);
    r = await chat(k.key, 'ultra-model', 'hi'); assert.equal(r.status, 200); await r.text();
    assert.equal(await pct('ua'), 41, 'Ultra-модель списала дневной лимит по весу: 1 + 40 из 100');
    await dev('/api/dev/keys/' + k.item.id, { uid: 'ua', method: 'PATCH', body: { allow_ultra: false } });
    assert.equal((await chat(k.key, 'ultra-model', 'hi')).status, 403);
    assert.equal(await pct('ua'), 41);
    assert.equal((await dev('/api/dev/keys/' + k.item.id, { uid: 'ua', method: 'PATCH', body: { req_cap: 0 } })).status, 400);
    const st = (await state('ua')).keys[0];
    assert.deepEqual([st.allow_ultra, st.req_cap], [false, null]); assert.equal('ultra_cap' in st, false);
  });

  await t.test('Ultra model spends the daily limit by its weight, with no context surcharge; the cabinet shows percentages only', async () => {
    ultra('ub');
    const { key } = await mkKey('ub', { allow_ultra: true });
    let r = await chat(key, 'ultra-model', 'hi'); assert.equal(r.status, 200); await r.text();
    // запись в api_log сервер делает уже после конца ответа — на загруженной машине клиент успевает раньше, поэтому ждём её
    assert.equal(await waitFor(() => rows('ub') === 1), true); assert.equal(row('ub').cost, 40, 'в журнале — вес модели (внутренняя единица)');
    assert.equal(await pct('ub'), 40);
    // длинный контекст (~37k токенов в tools) стоит столько же: доплаты за контекст больше нет; потолок длины ответа Ultra-моделей остался
    const tools = [{ type: 'function', function: { name: 'big', description: 'd'.repeat(130000), parameters: { type: 'object', properties: {} } } }];
    r = await chat(key, 'ultra-model', 'hi', { tools, max_tokens: 50000 }); assert.equal(r.status, 200); await r.text();
    assert.equal(await waitFor(() => rows('ub') === 2), true); assert.equal(row('ub').cost, 40);
    const sent = fake.state.bodies[fake.state.bodies.length - 1];
    assert.equal(Math.max(sent.max_tokens || 0, sent.max_completion_tokens || 0), 8000, 'потолок длины ответа (maxOut) действует');
    const st = await state('ub');
    assert.deepEqual(Object.keys(st.usage).sort(), ['left', 'pct', 'resets_at', 'state', 'unlimited']);
    assert.deepEqual([st.usage.pct, st.usage.left, st.usage.state, st.usage.unlimited], [80, 20, 'warn', false]);
    const um = st.models.find((x) => x.id === 'ultra-model'), tm = st.models.find((x) => x.id === 'test-model');
    assert.deepEqual([um.ultra, um.cost_pct, um.available], [true, 13.3, true]); assert.deepEqual([tm.ultra, tm.cost_pct], [false, 0.3]);
    assert.equal('credits' in st, false); assert.deepEqual(st.ultra, { on: true });
    const logs = (await dev('/api/dev/logs', { uid: 'ub' })).data;
    assert.deepEqual(logs.items.map((x) => x.cost_pct), [13.3, 13.3], 'журнал запросов — в процентах (единая база Pro)');
    const stats = (await dev('/api/dev/usage', { uid: 'ub' })).data;
    assert.equal(stats.days[stats.days.length - 1].pct, 80); assert.equal(stats.by_model[0].pct, 80);
    for (const [name, body] of [['state', st], ['logs', logs], ['usage', stats]]) assert.doesNotMatch(JSON.stringify(body), NUMS, name);
  });

  await t.test('limit refusals carry no numbers: "not enough for this model" (heavy) and "daily limit reached"', async () => {
    ultra('uq');
    const { key } = await mkKey('uq', { allow_ultra: true });
    for (let i = 0; i < 2; i++) { const r = await chat(key, 'ultra-model', 'hi'); assert.equal(r.status, 200); await r.text(); }
    // осталось 20 из 100: на Ultra-модель (40) не хватает, лёгкая ещё пройдёт
    let r = await chat(key, 'ultra-model', 'hi'), j = await r.json();
    assert.equal(r.status, 429); assert.equal(j.error.code, 'insufficient_quota'); assert.equal(r.headers.get('x-should-retry'), 'false'); assert.ok(Number(r.headers.get('retry-after')) >= 60);
    assert.match(j.error.message, /Оставшегося дневного лимита не хватает для этой модели/); assert.match(j.error.message, /Not enough of the daily limit left for this model/);
    noNumbers(j.error.message);
    assert.equal(await pct('uq'), 80, 'отказ ничего не списал');
    const res = await Promise.all(Array.from({ length: 20 }, () => chat(key, 'test-model', 'hi')));
    await Promise.all(res.map((x) => x.text()));
    assert.equal(res.filter((x) => x.status === 200).length, 20);
    r = await chat(key, 'test-model', 'hi'); j = await r.json();
    assert.equal(r.status, 429); assert.equal(j.error.code, 'insufficient_quota');
    assert.match(j.error.message, /Дневной лимит исчерпан \(он общий с чатом\)\. Обновится в 00:00 по Москве — через /); assert.match(j.error.message, /Daily limit reached; it resets at 00:00 Moscow time/);
    noNumbers(j.error.message);
    const u = (await state('uq')).usage;
    assert.deepEqual([u.pct, u.left, u.state], [100, 0, 'full']);
    // тот же отказ в формате Anthropic
    r = await fetch(base + '/v1/messages', { method: 'POST', headers: { 'x-api-key': key, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'test-model', max_tokens: 50, messages: [{ role: 'user', content: 'hi' }] }) });
    j = await r.json();
    assert.equal(r.status, 429); assert.equal(j.error.type, 'rate_limit_error'); noNumbers(j.error.message);
  });

  await t.test('per-key daily request cap counts every model, Ultra included; there is no credit cap any more', async () => {
    ultra('ue');
    const a = await mkKey('ue', { allow_ultra: true, req_cap: 2 });
    for (let i = 0; i < 2; i++) { const r = await chat(a.key, 'test-model', 'hi'); assert.equal(r.status, 200); await r.text(); }
    let r = await chat(a.key, 'test-model', 'hi');
    assert.equal(r.status, 429); const j = await r.json(); assert.equal(j.error.code, 'insufficient_quota'); assert.match(j.error.message, /daily limit of 2 requests/);
    assert.ok(Number(r.headers.get('retry-after')) >= 60);
    // лимит запросов ключа действует и на Ultra-модель; отказ дневной лимит аккаунта не тратит
    const b = await mkKey('ue', { allow_ultra: true, req_cap: 1, ultra_cap: 7 });
    assert.equal('ultra_cap' in b.item, false, 'предела кредитов у ключа больше нет: поле не принимается и не отдаётся');
    r = await chat(b.key, 'ultra-model', 'hi'); assert.equal(r.status, 200); await r.text();
    const before = await pct('ue');
    assert.equal(before, 42, '1 + 1 + 40 из 100');
    r = await chat(b.key, 'ultra-model', 'hi');
    assert.equal(r.status, 429); assert.match((await r.json()).error.message, /daily limit of 1 requests/);
    assert.equal(await pct('ue'), before, 'отказ ничего не списал');
    // параллельные запросы не перепрыгивают предел (учитываются ещё не записанные в журнал)
    const c = await mkKey('ue', { req_cap: 3 });
    const res = await Promise.all(Array.from({ length: 8 }, () => chat(c.key, 'test-model', 'hi')));
    await Promise.all(res.map((x) => x.text()));
    assert.equal(res.filter((x) => x.status === 200).length, 3);
    assert.equal(store.db.prepare('SELECT requests FROM api_key_spend WHERE key_id = ?').get(c.item.id).requests, 3, 'счётчик ключа — ровно предел');
  });

  await t.test('Ultra models turned off by the admin: the request is refused and nothing is charged', async () => {
    ultra('uo');
    const { key } = await mkKey('uo', { allow_ultra: true });
    bill.saveCfg({ ultra: { on: false } });
    try {
      let r;
      assert.equal(await waitFor(async () => { r = await chat(key, 'ultra-model', 'hi'); if (r.status !== 403) await r.text(); return r.status === 403; }), true, 'настройка дошла до сервера');
      assert.match((await r.json()).error.message, /Модель временно отключена/);
      const before = await pct('uo');
      assert.equal((await chat(key, 'ultra-model', 'hi')).status, 403);
      assert.equal(await pct('uo'), before, 'отказ ничего не списал');
      assert.deepEqual((await state('uo')).ultra, { on: false });
      r = await chat(key, 'test-model', 'hi'); assert.equal(r.status, 200, 'обычные модели работают'); await r.text();
    } finally { bill.saveCfg({ ultra: { on: true } }); }
    assert.equal(await waitFor(async () => (await state('uo')).ultra.on === true), true);
  });

  await t.test('client abort before the first token: refunded up to 20 times per day, then kept', async () => {
    user('uf');
    const { key } = await mkKey('uf');
    const used = () => (store.kv.get('usage:' + mskDay(), {}).uf || {}).m || 0;
    const abort = async (n) => {
      const ac = new AbortController(), p = chat(key, 'test-model', 'HANG', {}, ac.signal).catch(() => {});
      assert.equal(await waitFor(() => fake.state.hung > 0), true);
      ac.abort(); await p;
      assert.equal(await waitFor(() => rows('uf') === n && fake.state.hung === 0), true);
    };
    const flushed = async () => { await delay(3300); return used(); }; // счётчик дня пишется в базу с задержкой 3 с
    for (let i = 1; i <= 20; i++) await abort(i);
    assert.equal(await flushed(), 0, 'первые 20 отказов вернули сообщение');
    assert.equal(row('uf').cost, 0);
    await abort(21);
    assert.equal(await flushed(), 1, 'двадцать первый остался списанным');
    assert.equal(row('uf').cost, 1); assert.equal(row('uf').status, 499);
    assert.equal(store.kv.get('abortrefund:' + mskDay(), {}).uf, 20);
    await abort(22);
    assert.equal(await flushed(), 2);
  });

  await t.test('referral bonus: concurrent requests spend one bonus message once', async () => {
    bill.saveCfg({ plans: [{ id: 'free', msgs: 2 }] }); // у Free — 2 сообщения в день
    user('ug');
    const k = await mkKey('ug');
    for (let i = 0; i < 2; i++) { const r = await chat(k.key, 'test-model', 'hi'); assert.equal(r.status, 200); await r.text(); }
    assert.equal((await chat(k.key, 'test-model', 'hi')).status, 429, 'дневной лимит исчерпан');
    store.users.update('ug', (x) => { x.refBonus = { n: 1, until: Date.now() + DAY }; });
    const res = await Promise.all(Array.from({ length: 6 }, () => chat(k.key, 'test-model', 'hi')));
    await Promise.all(res.map((x) => x.text()));
    assert.equal(res.filter((x) => x.status === 200).length, 1, 'бонус на одно сообщение — один успешный запрос');
    assert.equal(store.users.get('ug').refBonus.n, 0);
  });

  await t.test('auth lockout: failed attempts lock the IP, valid keys still pass, message tells the real wait', async () => {
    user('uh');
    const { key } = await mkKey('uh');
    const bad = 'prm_' + 'x'.repeat(42);
    let last;
    for (let i = 0; i < 31; i++) last = await fetch(base + '/v1/models', { headers: { Authorization: 'Bearer ' + bad } });
    assert.equal(last.status, 429);
    const j = await last.json();
    assert.match(j.error.message, /Wait \d+ min/); assert.doesNotMatch(j.error.message, /a minute/);
    assert.ok(Number(last.headers.get('retry-after')) > 60 && Number(last.headers.get('retry-after')) <= 600);
    const ok = await fetch(base + '/v1/models', { headers: { Authorization: 'Bearer ' + key } });
    assert.equal(ok.status, 200, 'верный ключ с заблокированного адреса проходит');
    assert.equal((await fetch(base + '/v1/models', { headers: { Authorization: 'Bearer ' + bad } })).status, 429);
  });

  await t.test('connect codes: guessing wrong codes is rate-limited per user; the device is shown as reported', async () => {
    user('ui');
    let status;
    for (let i = 0; i < 11; i++) status = (await dev('/api/dev/connect/BBBB-CCCC', { uid: 'ui' })).status;
    assert.equal(status, 429);
    assert.equal((await dev('/api/dev/connect/BBBB-DDDD', { uid: 'ui' })).status, 429);
    assert.equal((await dev('/api/dev/connect/BBBB-DDDD', { uid: 'uh' })).status, 404, 'у другого пользователя свой счётчик');
    const js = fs.readFileSync(path.join(dir, 'public', 'developers.js'), 'utf8');
    assert.match(js, /dv_dev_note/); assert.match(js, /allow_ultra/);
  });

  await t.test('connect flow never picks an Ultra model (the new key has no Ultra access)', async () => {
    ultra('cu');
    const keep = store.kv.get('settings', {});
    store.kv.set('settings', { ...keep, defaultModel: 'mu' });
    await delay(2200); // кэш настроек — 2 с
    try {
      const st = await (await fetch(base + '/api/connect/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client: 'codex', os: 'linux', host: 'h' }) })).json();
      assert.equal((await dev('/api/dev/connect/' + st.code, { uid: 'cu', body: { action: 'approve' } })).status, 200);
      await delay(1100);
      const r = await (await fetch(base + '/api/connect/poll', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ device: st.device }) })).json();
      assert.equal(r.status, 'approved');
      const slugs = store.kv.get('models', []).filter((m) => m.ultra).map((m) => m.slug || 'ultra-model');
      assert.ok(r.model && !slugs.includes(r.model) && r.model !== 'ultra-model', 'model: ' + r.model);
      assert.ok(r.fast && !slugs.includes(r.fast) && r.fast !== 'ultra-model', 'fast: ' + r.fast);
      const ok = await chat(r.key, r.model, 'hi'); assert.equal(ok.status, 200); await ok.text();
    } finally { store.kv.set('settings', keep); }
  });

  await t.test('playground obeys the admin switch for the API', async () => {
    user('uj');
    const body = { model: 'test-model', messages: [{ role: 'user', content: 'hi' }] };
    store.kv.set('settings', { defaultModel: 'm1', api: false });
    let r;
    for (let i = 0; i < 50; i++) { r = await dev('/api/dev/playground', { uid: 'uj', body }); if (r.status === 403) break; await delay(100); }
    store.kv.set('settings', { defaultModel: 'm1' });
    assert.equal(r.status, 403); assert.match(r.data.error, /turned off/);
  });
});
