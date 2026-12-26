// Память разговора в /ide (chat-thread.js): модель помнит свои действия, длинный разговор сжимается, правки можно отменить.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), http = require('http');
const { copyApp, seed, startServer, rm } = require('../test/helpers');
const { cleanSteps, stat } = require('../chat-thread');

const DAY = Date.now() + 1e10;
const USERS = [{ id: 'u1', login: 'anna', email: 'anna@example.com', plan: 'max', until: DAY }, { id: 'u2', login: 'boris', email: 'boris@example.com', plan: 'max', until: DAY }];
const sse = (res, events) => { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); for (const e of events) res.write('data: ' + JSON.stringify(e) + '\n\n'); res.end('data: [DONE]\n\n'); };
const say = (text) => [{ choices: [{ delta: { content: text } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }] }];
const call = (name, args) => [{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c' + Math.random().toString(36).slice(2), function: { name, arguments: JSON.stringify(args) } }] } }] }, { choices: [{ delta: {}, finish_reason: 'tool_calls' }] }];

// reply(тело запроса, номер) → события; { status, text } — отказ поставщика
async function site(t, reply, model = {}) {
  const dir = copyApp(), seen = [];
  const mock = http.createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    if (!raw) return res.end('{}'); // сервер сам проверяет, жив ли поставщик
    const b = JSON.parse(raw); if (!b.stream) return res.end(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
    if (JSON.stringify(b).includes('get_weather')) return sse(res, say('ok')); // проверка модели сервером
    seen.push(b); const r = reply(b, seen.length);
    if (r.status) { res.writeHead(r.status); return res.end(r.text); }
    sse(res, r);
  });
  await new Promise((ok) => mock.listen(0, '127.0.0.1', ok));
  seed(dir, { users: USERS, sessions: { one: 'u1', two: 'u2' } });
  fs.writeFileSync(path.join(dir, 'data', 'models.json'), JSON.stringify([{ id: 'm', name: 'Mock', modelId: 'mock', baseUrl: `http://127.0.0.1:${mock.address().port}/v1`, apiKey: 'dummy', ...model }]));
  const s = await startServer(dir, { CLOUD_RUNNER: 'local' });
  t.after(async () => { await s.stop(); mock.closeAllConnections(); mock.close(); rm(dir); });
  const own = (id) => ({ 'X-Premier-Owner': id });
  const ask = async (cid, mid, messages, more = {}) => {
    const r = await s.req('POST', '/api/chat', { token: 'one', headers: own('u1'), body: { model: 'm', mid, runMode: 'agent', cloudMode: 'on', webMode: 'off', timeline: 1, planner: 1, control: 1, code: false, thread: { cid }, workspace: { folder: '~/app' }, messages, ...more } });
    assert.equal(r.status, 200, r.text);
    const events = r.text.split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
    return { events, text: events.filter((e) => e.t).map((e) => e.t).join(''), get: (k) => events.filter((e) => e[k]).map((e) => e[k]) };
  };
  return { ...s, ask, seen, dir, file: (p) => path.join(dir, 'data', 'cloud', 'u1', p), own };
}
const user = (mid, content) => ({ role: 'user', mid, content }), bot = (mid, content) => ({ role: 'assistant', mid, content });
const last = (b) => { const m = b.messages.at(-1); return typeof m.content === 'string' ? m.content : ''; };
const isDigest = (b) => /^Ты сжимаешь/.test(b.messages[0].content);

test('следующий ответ видит прошлые действия с результатами и весь разговор, а не 40 сообщений', async (t) => {
  const s = await site(t, (b) => (last(b).includes('создай') ? call('computer_write', { path: '~/app/a.txt', content: 'раз\nдва\n' }) : b.messages.at(-1).role === 'tool' ? say('Создал a.txt') : say('Помню')));
  const old = Array.from({ length: 60 }, (_, i) => (i % 2 ? bot('o' + i, 'ответ ' + i) : user('o' + i, 'вопрос ' + i)));
  const first = await s.ask('c1', 'a1', [...old, user('q1', 'создай файл')]);
  assert.equal(first.text, 'Создал a.txt'); assert.equal(fs.readFileSync(s.file('app/a.txt'), 'utf8'), 'раз\nдва\n');
  assert.equal(s.seen[0].messages.length, 62, 'системная подсказка, 60 прежних сообщений и вопрос'); assert.equal(s.seen[0].messages[1].content, 'вопрос 0');
  assert.match(s.seen[0].messages[0].content, /Папка проекта: ~\/app/);
  await s.ask('c1', 'a2', [...old, user('q1', 'создай файл'), bot('a1', 'Создал a.txt'), user('q2', 'что ты сделал?')]);
  const m = s.seen.at(-1).messages, at = m.findIndex((x) => x.tool_calls);
  assert.equal(JSON.parse(m[at].tool_calls[0].function.arguments).content, 'раз\nдва\n');
  assert.equal(m[at + 1].role, 'tool'); assert.equal(m[at + 1].tool_call_id, m[at].tool_calls[0].id); assert.match(m[at + 1].content, /^Готово/);
  assert.deepEqual(m.slice(at + 2).map((x) => [x.role, x.content]), [['assistant', 'Создал a.txt'], ['user', 'что ты сделал?']]);
  assert.ok(!JSON.stringify(m).includes('"mid"'), 'служебные поля поставщику не уходят');
  const meter = first.get('ctx').at(-1); assert.ok(meter.used > 0 && meter.limit === 128000);
});

test('обычный чат сайта не изменился: без thread уходят последние 40 сообщений', async (t) => {
  const s = await site(t, () => say('ok'));
  await s.ask('c1', 'a1', Array.from({ length: 61 }, (_, i) => (i % 2 ? bot('o' + i, 'ответ ' + i) : user('o' + i, 'вопрос ' + i))), { thread: undefined, cloudMode: 'off' });
  assert.equal(s.seen[0].messages.length, 41); assert.ok(!s.seen[0].messages[0].content.includes('ПРИЛОЖЕНИЕ PREMIER'));
});

test('инструкции проекта из PREMIER.md попадают в подсказку; режим плана только читает', async (t) => {
  let n = 0;
  const s = await site(t, (b) => (last(b).includes('план') && !n++ ? call('computer_write', { path: '~/app/x.txt', content: 'x' }) : say('1. Сделать')));
  fs.mkdirSync(s.file('app'), { recursive: true }); fs.writeFileSync(s.file('app/PREMIER.md'), 'Отступ — два пробела.');
  const r = await s.ask('c1', 'a1', [user('q1', 'составь план')], { workspace: { folder: '~/app', plan: true } });
  assert.match(s.seen[0].messages[0].content, /PREMIER\.md[^\n]*\nОтступ — два пробела\./);
  assert.deepEqual(s.seen[0].tools.map((x) => x.function.name).sort(), ['computer_list', 'computer_read']);
  assert.equal(fs.existsSync(s.file('app/x.txt')), false); assert.equal(r.text, '1. Сделать');
});

test('правки ответа: список, содержимое, отмена; файл, изменённый позже, не затирается', async (t) => {
  let step = 0;
  const s = await site(t, (b) => {
    if (last(b).includes('правь')) step = 1; else if (b.messages.at(-1).role === 'tool') step++; else return say('ок');
    return step === 1 ? call('computer_edit', { path: '~/app/a.txt', old: 'два', new: 'два\nтри' }) : step === 2 ? call('computer_write', { path: '~/app/new.txt', content: 'новый\n' }) : say('Готово');
  });
  fs.mkdirSync(s.file('app'), { recursive: true }); fs.writeFileSync(s.file('app/a.txt'), 'раз\nдва\n');
  const r = await s.ask('c1', 'a1', [user('q1', 'правь')]);
  assert.deepEqual(r.get('change').map((c) => [c.kind, c.path, c.add, c.del]), [['edit', 'app/a.txt', 1, 0], ['create', 'app/new.txt', 1, 0]]);
  const { edits } = (await s.req('GET', '/api/ide/edits?cid=c1', { token: 'one' })).json; assert.equal(edits.length, 2);
  const one = (await s.req('GET', '/api/ide/edit?id=' + edits[0].id, { token: 'one' })).json; assert.equal(one.old, 'раз\nдва\n'); assert.equal(one.new, 'раз\nдва\nтри\n');
  // чужие правки и разговоры не видны
  assert.deepEqual((await s.req('GET', '/api/ide/edits?cid=c1', { token: 'two' })).json.edits, []); assert.equal((await s.req('GET', '/api/ide/edit?id=' + edits[0].id, { token: 'two' })).status, 404);
  assert.equal((await s.req('POST', '/api/ide/undo', { token: 'one', body: { cid: 'c1', mid: 'a1' } })).status, 403, 'без заголовка своей страницы');
  fs.writeFileSync(s.file('app/new.txt'), 'правил человек\n');
  const u = (await s.req('POST', '/api/ide/undo', { token: 'one', headers: s.own('u1'), body: { cid: 'c1', mid: 'a1' } })).json;
  assert.deepEqual(u, { done: ['app/a.txt'], kept: ['app/new.txt'] });
  assert.equal(fs.readFileSync(s.file('app/a.txt'), 'utf8'), 'раз\nдва\n'); assert.equal(fs.readFileSync(s.file('app/new.txt'), 'utf8'), 'правил человек\n');
  await s.ask('c1', 'a2', [user('q1', 'правь'), bot('a1', 'Готово'), user('q2', 'дальше')]);
  assert.ok(s.seen.at(-1).messages.some((m) => /пользователь отменил правки.*app\/a\.txt/.test(m.content)), 'модель знает об отмене');
});

test('разговор больше окна модели сжимается один раз, последние сообщения остаются целиком', async (t) => {
  const s = await site(t, (b) => (isDigest(b) ? say('Пользователь делает магазин. Порт 4567.') : say('ок')), { ctx: 8000 });
  const long = 'слово '.repeat(700), list = Array.from({ length: 12 }, (_, i) => (i % 2 ? bot('m' + i, `ответ${i} ` + long) : user('m' + i, `вопрос${i} ` + long)));
  const r = await s.ask('c1', 'a1', [...list, user('q1', 'продолжаем')]);
  const digests = () => s.seen.filter(isDigest).length, made = digests(); assert.ok(made >= 1);
  assert.ok(r.get('ctx').some((c) => c.compacted > 0 && /Порт 4567/.test(c.digest)));
  const sent = s.seen.at(-1).messages; assert.match(sent[0].content, /СВОДКА РАННЕЙ ЧАСТИ[\s\S]*Порт 4567/); assert.equal(sent.at(-1).content, 'продолжаем'); assert.ok(sent.length < 10);
  const all = JSON.stringify(s.seen.filter(isDigest)); for (let i = 0; i < 8; i += 2) assert.ok(all.includes(`вопрос${i} `), 'в сводку попало сообщение ' + i);
  await s.ask('c1', 'a2', [...list, user('q1', 'продолжаем'), bot('a1', 'ок'), user('q2', 'ещё')]);
  assert.equal(digests(), made, 'готовая сводка используется снова'); assert.match(s.seen.at(-1).messages[0].content, /Порт 4567/);
  // первое сообщение исправили: старая сводка описывает другой разговор
  await s.ask('c1', 'a3', [user('z1', 'новый вопрос')]);
  assert.ok(!s.seen.at(-1).messages[0].content.includes('Порт 4567'));
});

test('маленькое окно, почти занятое подсказкой: сообщения сжимаются, а не пропадают', async (t) => {
  const s = await site(t, (b) => (isDigest(b) ? say('Пользователь просил синюю кнопку.') : say('ок')), { ctx: 9000 });
  const r = await s.ask('c1', 'a1', [user('q0', 'кнопка синяя ' + 'слово '.repeat(500)), bot('a0', 'сделал ' + 'слово '.repeat(500)), user('q1', 'дальше')]);
  assert.ok(r.get('ctx').some((c) => c.compacted === 1)); assert.ok(!r.get('ctx').some((c) => c.dropped));
  assert.match(s.seen.at(-1).messages[0].content, /синюю кнопку/);
});

test('огромный разговор сжимается не больше чем за шесть запросов и списывается как одно сообщение', async (t) => {
  const s = await site(t, (b) => (isDigest(b) ? say('Сводка очень длинного разговора.') : say('ок')), { ctx: 9000 });
  const list = Array.from({ length: 600 }, (_, i) => (i % 2 ? bot('m' + i, 'ответ ' + i + ' ' + 'слово '.repeat(200)) : user('m' + i, 'вопрос номер ' + i)));
  const r = await s.ask('c1', 'a1', [...list, user('q1', 'дальше')]);
  const n = s.seen.filter(isDigest).length; assert.ok(n >= 1 && n <= 7, 'запросов: ' + n);
  assert.ok(r.get('ctx').some((c) => c.compacted > 250)); assert.ok(!r.get('ctx').some((c) => c.dropped));
  assert.ok(JSON.stringify(s.seen[0]).includes('вопрос номер 0'), 'начало разговора в сводке есть');
  assert.equal(r.get('diag')[0].charged, 2, 'само сообщение и одно сжатие');
});

test('ручное сжатие и отказ поставщика «не помещается»: предел запоминается, запрос повторяется', async (t) => {
  let refused = 0;
  const s = await site(t, (b) => (isDigest(b) ? say('Сводка разговора о магазине на порту 4567.') : JSON.stringify(b).length > 30000 ? (refused++, { status: 400, text: JSON.stringify({ error: { message: "This model's maximum context length is 9000 tokens" } }) }) : say('ок')));
  const long = 'word '.repeat(1500), list = Array.from({ length: 10 }, (_, i) => (i % 2 ? bot('m' + i, long) : user('m' + i, long)));
  const r = await s.ask('c1', 'a1', [...list, user('q1', 'дальше')]);
  assert.equal(r.text, 'ок'); assert.equal(refused, 1); assert.equal(r.get('ctx').at(-1).limit, 9000);
  const c = await s.ask('c2', 'b1', [user('q1', 'раз'), bot('b0', 'ответ раз'), user('q2', 'два'), bot('b01', 'ответ два')], { thread: { cid: 'c2', compact: true } });
  assert.equal(c.get('ctx').find((x) => x.compacted)?.compacted, 1); assert.match(c.text, /сжата в сводку/);
});

test('разговоры: список, поиск по тексту, удаление вместе с памятью', async (t) => {
  const s = await site(t, (b) => (b.messages.at(-1).role === 'tool' ? say('ок') : call('computer_write', { path: '~/app/a.txt', content: 'x' })));
  await s.ask('c1', 'a1', [user('q1', 'создай')]);
  const chat = { id: 'c1', title: 'Магазин', app: 'ide', folder: '~/app', msgs: [{ id: 'q1', r: 'u', t: 'Создай «Витрину»' }] };
  const put = (body, headers = s.own('u1')) => s.req('PUT', '/api/ide/chat', { token: 'one', body, headers });
  const saved = await put({ base: 0, data: chat }); assert.equal(saved.status, 200);
  assert.equal((await put({ base: 0, data: chat }, {})).status, 403);
  const stale = await put({ base: 0, data: { ...chat, title: 'Старая вкладка' } }); assert.equal(stale.status, 409); assert.equal(stale.json.data.title, 'Магазин');
  assert.equal((await s.req('GET', '/api/sync?since=0', { token: 'one' })).json.chats[0].data.title, 'Магазин', 'разговор виден и в обычном чате');
  const { chats } = (await s.req('GET', '/api/ide/chats', { token: 'one' })).json; assert.equal(chats[0].title, 'Магазин'); assert.equal(chats[0].folder, '~/app');
  assert.deepEqual((await s.req('GET', '/api/ide/chats?q=' + encodeURIComponent('витрину'), { token: 'one' })).json.ids, ['c1']);
  assert.deepEqual((await s.req('GET', '/api/ide/chat?id=c1', { token: 'one' })).json.data, chat); assert.equal((await s.req('GET', '/api/ide/chat?id=c1', { token: 'two' })).status, 404);
  assert.equal((await s.req('DELETE', '/api/ide/chat?id=c1', { token: 'one', headers: s.own('u1') })).status, 200);
  assert.deepEqual((await s.req('GET', '/api/ide/edits?cid=c1', { token: 'one' })).json.edits, []);
  assert.deepEqual((await s.req('GET', '/api/ide/chats', { token: 'one' })).json.chats, []);
});

test('окно контекста из панели: сохраняется, отдаётся в форму и не теряется при правке других полей', async (t) => {
  const s = await site(t, () => say('ок')), { json: { token } } = await s.req('POST', '/api/admin/login', { body: { password: 'Test-Admin-Pass-2026' } }), headers = { Authorization: 'Bearer ' + token };
  const get = async () => (await s.req('GET', '/api/admin/models', { headers })).json[0], patch = async (body) => assert.equal((await s.req('PATCH', '/api/admin/models/m', { headers, body })).status, 200);
  await patch({ ctx: '64000' }); assert.equal((await get()).ctx, 64000);
  await patch({ name: 'Mock 2' }); assert.equal((await get()).ctx, 64000);
  assert.equal((await s.ask('c1', 'a1', [user('q1', 'привет')])).get('ctx').at(-1).limit, 64000);
  await patch({ ctx: '' }); assert.equal((await get()).ctx, '');
  const add = await s.req('POST', '/api/admin/models/bulk', { headers, body: { baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'dummy', models: [{ modelId: 'big', name: 'Big', ctx: 1000000 }] } }); assert.equal(add.status, 200, add.text);
  assert.equal((await s.req('GET', '/api/admin/models', { headers })).json.find((x) => x.name === 'Big').ctx, 1000000, 'окно из каталога поставщика');
});

test('остановленный ответ: у каждого вызова есть результат; подсчёт строк', () => {
  const c = (id) => ({ id, type: 'function', function: { name: 'computer_run', arguments: '{"command":"ls"}' } });
  const out = cleanSteps([{ role: 'assistant', content: null, tool_calls: [c('1'), c('2')] }, { role: 'tool', tool_call_id: '1', content: 'ok' }]);
  assert.deepEqual(out.map((m) => m.role), ['assistant', 'tool', 'tool']); assert.match(out[2].content, /остановлен/);
  assert.deepEqual(stat('a\nb\n', 'a\nc\nd\n'), { add: 2, del: 1 }); assert.deepEqual(stat('', 'a\n'), { add: 1, del: 0 });
});
