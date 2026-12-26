// IDE (/ide): вход, тариф, папка пользователя, защита от перезаписи, слежение за файлами, жизнь процесса ide/bin/premier-ide.
// Сам процесс проверяют тесты Go: cd ide/helper && go test ./...
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { copyApp, seed, startServer, rm, ROOT } = require('../test/helpers');

const BUILT = fs.existsSync(path.join(ROOT, 'ide', 'bin', 'premier-ide'));
const opts = { skip: BUILT ? false : 'нет ide/bin/premier-ide — соберите: ide/build-helper.sh' };
const PAID = { id: 'u1', login: 'anna', email: 'anna@example.com', plan: 'pro', until: Date.now() + 1e10 };
const FREE = { id: 'u2', login: 'free', email: 'free@example.com' };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

async function site(t, env = {}) {
  const dir = copyApp(), tmp = path.join(dir, 'tmp'); fs.mkdirSync(tmp);
  seed(dir, { users: [PAID, FREE], sessions: { paid: 'u1', free: 'u2' } });
  const s = await startServer(dir, { CLOUD_RUNNER: 'local', TMPDIR: tmp, ...env });
  let dead = false; // stop() ждёт завершения и второй раз не дождался бы
  t.after(async () => { if (!dead) await s.stop(); rm(dir); });
  const crash = () => { dead = true; return s.crash(); }, stop = () => { dead = true; return s.stop(); };
  const sockets = () => fs.readdirSync(tmp).filter((n) => n.startsWith('premier-ide-')).length;
  const put = async (token, p, rev, body, owner) => {
    const headers = { Cookie: 'premier_session=' + token, ...(owner ? { 'X-Premier-Owner': owner } : {}) };
    const r = await fetch(s.base + '/api/ide/file?' + new URLSearchParams({ path: p, rev }), { method: 'PUT', body, headers });
    return { status: r.status, json: await r.json() };
  };
  return { ...s, dir, put, crash, stop, sockets, home: (id) => path.join(dir, 'data', 'cloud', id) };
}
// процессы, запущенные из этой копии сайта
const helpers = (dir) => fs.readdirSync('/proc').filter((n) => {
  if (!/^\d+$/.test(n)) return false;
  try { return fs.readlinkSync(path.join('/proc', n, 'exe')).startsWith(dir); } catch { return false; }
});

test('страница и API закрыты без входа; страница получает данные только своего аккаунта', async (t) => {
  const s = await site(t);
  const out = await s.req('GET', '/ide'); assert.equal(out.status, 302); assert.equal(out.headers.get('location'), '/login');
  for (const p of ['status', 'tree', 'file?path=a', 'paths', 'search?q=a']) assert.equal((await s.req('GET', '/api/ide/' + p)).status, 401, p);
  const page = await s.req('GET', '/ide', { token: 'paid' });
  assert.equal(page.status, 200); assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.match(page.text, /window\.ME=\{"id":"u1"/);
  assert.ok(!page.text.includes('anna@example.com') && !page.text.includes('__V__') && !page.text.includes('<!--ME-->'));
  for (const f of ['/ide/app.js', '/ide/app.css']) { assert.ok(page.text.includes(f), f); assert.equal((await s.req('GET', f)).status, 200, f); }
});

test('файл: создание, чтение, сохранение с проверкой версии, выход из папки закрыт', opts, async (t) => {
  const s = await site(t), file = path.join(s.home('u1'), 'a.txt');
  const a = await s.put('paid', 'a.txt', '', 'раз', 'u1'); assert.equal(a.status, 200); assert.ok(a.json.rev);
  assert.equal(fs.readFileSync(file, 'utf8'), 'раз');
  const r = await s.req('GET', '/api/ide/file?path=a.txt', { token: 'paid' });
  assert.equal(r.text, 'раз'); assert.equal(r.headers.get('x-ide-rev'), a.json.rev);
  const b = await s.put('paid', 'a.txt', a.json.rev, 'два', 'u1'); assert.equal(b.status, 200);
  const old = await s.put('paid', 'a.txt', a.json.rev, 'три', 'u1'); assert.equal(old.status, 412); assert.equal(old.json.rev, b.json.rev);
  assert.equal(fs.readFileSync(file, 'utf8'), 'два');
  assert.equal((await s.put('paid', '../u2/x', '', 'x', 'u1')).status, 400);
  fs.symlinkSync(path.join(s.dir, 'data'), path.join(s.home('u1'), 'out'));
  assert.equal((await s.req('GET', '/api/ide/tree?path=out', { token: 'paid' })).status, 403);
  // вкладку другого аккаунта останавливает общая защита сайта, запрос с чужой страницы (без заголовка) — сама IDE
  const other = await s.put('paid', 'b.txt', '', 'x', 'u2'); assert.equal(other.status, 409); assert.equal(other.json.error, 'account_changed');
  const foreign = await s.put('paid', 'b.txt', '', 'x'); assert.equal(foreign.status, 403); assert.equal(foreign.json.code, 'owner');
  assert.ok(!fs.existsSync(path.join(s.home('u1'), 'b.txt')));
});

test('без тарифа файлы можно читать, но не менять', opts, async (t) => {
  const s = await site(t), file = path.join(s.home('u2'), 'old.txt');
  assert.equal((await s.req('GET', '/api/ide/tree', { token: 'free' })).status, 404);
  assert.equal(fs.existsSync(s.home('u2')), false, 'чтение не создаёт папку');
  fs.mkdirSync(s.home('u2'), { recursive: true }); fs.writeFileSync(file, 'было');
  assert.equal((await s.req('GET', '/api/ide/status', { token: 'free' })).json.plan, false);
  assert.deepEqual((await s.req('GET', '/api/ide/tree', { token: 'free' })).json.items, [{ n: 'old.txt' }]);
  assert.equal((await s.req('GET', '/api/ide/file?path=old.txt', { token: 'free' })).text, 'было');
  const w = await s.put('free', 'old.txt', '*', 'стало', 'u2'); assert.equal(w.status, 403); assert.equal(w.json.code, 'plan');
  for (const p of ['mkdir', 'move']) {
    const r = await s.req('POST', '/api/ide/' + p, { token: 'free', body: { path: 'x', from: 'old.txt', to: 'x' }, headers: { 'X-Premier-Owner': 'u2' } });
    assert.equal(r.status, 403, p); assert.equal(r.json.code, 'plan', p);
  }
  assert.equal(fs.readFileSync(file, 'utf8'), 'было');
});

test('изменение на диске будит ожидание, ожиданий не больше 12; поиск видит новый текст', opts, async (t) => {
  const s = await site(t), { json: { rev } } = await s.put('paid', 'a.txt', '', 'раз', 'u1');
  const wait = () => s.req('POST', '/api/ide/changes', { token: 'paid', body: { dirs: {}, files: { 'a.txt': rev } } });
  const all = Array.from({ length: 12 }, wait);
  await sleep(500);
  assert.equal((await wait()).status, 429);
  fs.writeFileSync(path.join(s.home('u1'), 'a.txt'), 'программа изменила файл');
  for (const r of await Promise.all(all)) { assert.equal(r.status, 200); assert.ok(r.json.files['a.txt'] && r.json.files['a.txt'] !== rev); }
  const found = await s.req('GET', '/api/ide/search?' + new URLSearchParams({ q: 'программа' }), { token: 'paid' });
  assert.equal(found.status, 200); assert.ok(found.text.includes('a.txt'));
});

test('процесс файлов перезапускается после сбоя и завершается вместе с сайтом', opts, async (t) => {
  const s = await site(t), read = () => s.req('GET', '/api/ide/tree', { token: 'paid' });
  assert.equal(helpers(s.dir).length, 0, 'до первого запроса процесса нет');
  assert.equal((await read()).status, 200);
  const [pid] = helpers(s.dir); assert.ok(pid); process.kill(Number(pid), 'SIGKILL');
  await sleep(2300);
  assert.equal((await read()).status, 200); assert.equal(helpers(s.dir).length, 1);
  await s.crash();
  for (let i = 0; i < 50 && helpers(s.dir).length; i++) await sleep(100);
  assert.equal(helpers(s.dir).length, 0);
  const calm = await site(t);
  assert.equal((await calm.req('GET', '/api/ide/tree', { token: 'paid' })).status, 200); assert.equal(calm.sockets(), 1);
  await calm.stop(); assert.equal(calm.sockets(), 0, 'обычная остановка убирает папку сокета');
});

test('инструкции для модели не публикуются вместе с сайтом', async (t) => {
  const s = await site(t), at = path.join(s.home('u1'), 'shop'); fs.mkdirSync(at, { recursive: true });
  fs.writeFileSync(path.join(at, 'index.html'), '<h1>Магазин</h1>'); for (const f of ['PREMIER.md', 'AGENTS.md', 'CLAUDE.md']) fs.writeFileSync(path.join(at, f), 'пароль от стенда');
  const r = await s.req('POST', '/api/cloud/sites', { token: 'paid', body: { path: '~/shop' } }); assert.equal(r.status, 200, r.text);
  const url = new URL(r.json.url ?? r.json.path, s.base).pathname.replace(/\/$/, '');
  for (const f of ['PREMIER.md', 'AGENTS.md', 'CLAUDE.md']) { const x = await s.req('GET', url + '/' + f); assert.ok(!x.text.includes('пароль'), f); }
});

test('облачный компьютер выключен или процесс не собран — понятный отказ', async (t) => {
  const off = await site(t, { CLOUD_RUNNER: 'off' });
  assert.equal((await off.req('GET', '/api/ide/status', { token: 'paid' })).json.code, 'off');
  const none = await site(t, { IDE_HELPER: '/nonexistent' });
  assert.equal((await none.req('GET', '/api/ide/status', { token: 'paid' })).json.helper, false);
  const r = await none.req('GET', '/api/ide/tree', { token: 'paid' }); assert.equal(r.status, 503); assert.equal(r.json.code, 'helper');
  assert.equal((await none.req('GET', '/api/ide/preview?port=3000', { token: 'paid' })).status, 404, 'превью не настроено');
});
