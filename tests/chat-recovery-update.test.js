'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const chatStream = require('../chat-stream');

const source = fs.readFileSync(path.join(__dirname, '../public/js/05-chat.js'), 'utf8');
const lines = (text) => new Response(text, { headers: { 'Content-Type': 'application/x-ndjson' } });
const missing = () => new Response(null, { status: 404 });

function client(responses, partial = {}) {
  const msg = { id: 'answer', r: 'a', t: '', ...partial }, chat = { id: 'chat', msgs: [msg] };
  const calls = [], snapshots = [], writes = [], events = {};
  const noop = () => {}, page = { addEventListener: (name, fn) => { events[name] = fn; } };
  const ctx = {
    navigator: { onLine: true }, window: page, document: page, AbortController, TextDecoder,
    S: { chats: [chat], projects: [], cur: chat.id }, A: {}, liveMap: new Map(), busyMap: new Map(), resumeMap: new Map(),
    setInterval: noop, setTimeout: (fn, ms) => { if (ms === 2000) queueMicrotask(fn); }, clearTimeout: noop,
    render: noop, renderChat: noop, renderPlan: noop, requestAnimationFrame: noop, toast: noop, toBottom: noop, toLogin: noop,
    buildHistory: (list) => list, curModel: () => ({ id: 'm', name: 'Test' }), PremierArtifact: { forChat: noop, extract: () => [] },
    agUsable: noop, clUsable: noop, fsInfo: noop, fsCancel: noop, pushNow: noop, settleRemote: noop, fsHandle: (op) => writes.push(op),
    anyBusy: () => !!ctx.busyMap.size, save: () => ctx.persistLocal(), persistLocal: () => snapshots.push(structuredClone(msg)),
    fetch: async (url, opts) => {
      calls.push({ url, method: opts.method || 'GET', body: opts.body });
      const next = responses.shift();
      return typeof next === 'function' ? next(ctx, opts) : next;
    },
  };
  vm.runInNewContext(source, ctx);
  return { msg, calls, snapshots, writes, events, ctx, chat, run: (resume = false) => ctx.stream(chat, msg, resume) };
}

test('обрыв NDJSON: #kb не меняет номер, битая строка перечитывается, fin без переноса завершает ответ', async () => {
  const c = client([
    lines('{"t":"Раз"}\n#kb\n{"t":\n{"t":"лишнее"}\n{"fin":1}\n'),
    lines('{"t":" два"}\r\n{"t":"обрыв'),
    lines('{"t":" три"}\n{"e":"обрыв модели"}\n{"diag":{"outcome":"upstream_error"}}\n{"fin":1}'),
  ]);
  await c.run();
  assert.equal(c.msg.t, 'Раз два три');
  assert.equal(c.msg.err, 'обрыв модели');
  assert.equal(c.msg.diag.outcome, 'upstream_error');
  assert.deepEqual(c.calls.map((x) => x.url), ['/api/chat', '/api/chat/resume?g=answer&from=1', '/api/chat/resume?g=answer&from=2']);
  assert.equal(c.msg.pendingGen, undefined);
});

test('обрыв до заголовков: даже при раннем 404 проверяем только тот же id, POST не повторяется', async () => {
  const c = client([() => { throw new TypeError('Failed to fetch'); }, missing(), lines('{"t":"готово"}\n{"fin":1}\n')]);
  await c.run();
  assert.deepEqual(c.calls.map((x) => x.method), ['POST', 'GET', 'GET']);
  assert.equal(c.calls[1].url, c.calls[2].url); assert.equal(c.msg.t, 'готово'); assert.ok(!c.msg.err);
});

test('ранний отказ: клиент не пытается дочитать отвергнутый запрос и освобождает чат', async () => {
  for (const status of [401, 413, 429, 503]) {
    const c = client([Response.json({ error: 'отказ', ...(status === 503 && { code: 'maintenance' }) }, { status })]);
    await c.run();
    assert.equal(c.calls.length, 1); assert.ok(c.msg.err); assert.equal(c.msg.live, false);
    assert.ok(!c.msg.pendingGen); assert.equal(c.ctx.busyMap.size, 0); assert.equal(c.ctx.liveMap.size, 0);
  }
});

test('потеря сети и повторный вход не стирают начало; новые данные не дублируются, записи в папку не проигрываются', async () => {
  const at = Date.now() - 60000, partial = { t: 'Уже видно', sentAt: at, pendingGen: at };
  const c = client([lines('{"t":"Уже"}\n'), missing()], partial);
  await c.run(true);
  assert.equal(c.msg.t, partial.t); assert.ok(c.msg.err); assert.ok(!c.msg.pendingGen);
  assert.ok(c.snapshots.every((m) => m.t === partial.t));
  const offline = client([], partial);
  offline.ctx.navigator.onLine = false;
  await offline.run(true);
  assert.equal(offline.msg.pendingGen, at); assert.equal(offline.msg.t, partial.t);
  const retry = client([lines('{"fs":{"cid":"old"}}\n{"t":"Уже"}\n{"t":" видно целиком"}\n{"fin":1}\n')], offline.msg);
  await retry.run(true);
  assert.deepEqual(retry.writes, []); assert.equal(retry.msg.t, 'Уже видно целиком');
  assert.ok(!retry.msg.err && !retry.msg.pendingGen);
});

test('уход со страницы сохраняет полученный текст; fin закрывает чтение без ожидания разрыва сокета', async () => {
  let pipe;
  const body = new ReadableStream({ start(controller) { pipe = controller; } });
  const c = client([lines(body)]);
  const running = c.run();
  pipe.enqueue(Buffer.from('{"t":"первая часть"}\n'));
  await new Promise(setImmediate);
  c.events.pagehide();
  const saved = c.snapshots.at(-1);
  assert.equal(saved.t, 'первая часть'); assert.ok(saved.pendingGen);
  pipe.enqueue(Buffer.from('{"t":" и вторая"}\n{"fin":1}\n'));
  await running;
  assert.equal(c.msg.t, 'первая часть и вторая'); assert.ok(!c.msg.pendingGen);
});

test('возврат из API: дочитывание в фоне не переключает чат, даже если выбрана новая беседа', async () => {
  for (const cur of [null, 'other']) {
    const c = client([lines('{"t":"готово"}\n{"fin":1}\n')], { pendingGen: Date.now() });
    c.ctx.S.cur = cur;
    c.ctx.window.premierReturningToChat = true;
    c.ctx.startPendingResume();
    await new Promise(setImmediate);
    assert.equal(c.ctx.S.cur, cur); assert.equal(c.msg.t, 'готово');
    assert.deepEqual(c.calls.map((x) => x.method), ['GET']);
  }
});

test('явное продолжение видит прерванный текст, но не включает ещё ожидаемый ответ', async () => {
  const c = client([lines('{"t":"конец"}\n{"fin":1}\n')]);
  c.chat.msgs.unshift({ r: 'a', t: 'начало', err: 'обрыв' }, { r: 'a', t: 'ждём', err: 'нет сети', pendingGen: Date.now() }, { r: 'u', t: 'продолжи' });
  await c.run();
  assert.deepEqual(JSON.parse(c.calls[0].body).messages.map((x) => x.t), ['начало', 'продолжи']);
});

test('отмена в ожидании дочитывания не начинает новый запрос и оставляет частичный текст', async () => {
  const c = client([lines('{"t":"часть"}\n'), (_ctx, opts) => new Promise((_, reject) => {
    opts.signal.addEventListener('abort', () => reject(opts.signal.reason));
    queueMicrotask(() => c.ctx.stop());
  }), Response.json({ ok: true })]);
  await c.run();
  assert.equal(c.msg.t, 'часть'); assert.ok(c.msg.cancelled); assert.ok(!c.msg.pendingGen);
  assert.equal(c.ctx.resumeMap.size, 0);
  assert.deepEqual(c.calls.map((x) => x.url), ['/api/chat', '/api/chat/resume?g=answer&from=1', '/api/chat/stop']);
});

test('повтор HTTP 503: закрываем Web ReadableStream, не трогаем начатый ответ и последнюю ошибку', async () => {
  const ac = new AbortController();
  let cancelled = 0;
  const failed = () => new Response(new ReadableStream({ cancel: () => { cancelled++; } }), { status: 503 });
  const retry = (r, i = 0) => chatStream.retryBeforeStream(r, i, ac.signal);
  assert.ok(await retry(failed()));
  assert.ok(await retry(failed(), 1));
  assert.equal(cancelled, 2);
  const last = new Response('busy', { status: 503 });
  assert.equal(await retry(last, 2), false); assert.equal(await last.text(), 'busy');
  assert.equal(await retry(last), false);
  assert.equal(await retry(new Response('text')), false);
  assert.equal(await retry(new Response(null, { status: 501 })), false);
  const reading = failed(), reader = reading.body.getReader();
  assert.equal(await retry(reading), false); reader.releaseLock();
  ac.abort(); assert.equal(await retry(failed()), false); assert.equal(cancelled, 2);
});

test('SSE: [DONE] завершает чтение, оборванная пачка инструментов не отправляется на выполнение', async () => {
  const collect = async (data) => Array.fromAsync(chatStream.events(new Response(data)));
  const frame = (choice) => 'data: ' + JSON.stringify({ choices: [choice] }) + '\n\n';
  const done = 'data: [DONE]\n\n';
  const event = frame({ delta: { content: 'часть' } });
  assert.equal((await collect(event + done + 'data: garbage\n')).length, 1);
  const tools = frame({ delta: { tool_calls: [
    { index: 0, function: { name: 'first', arguments: '{}' } },
    { index: 1, function: { name: 'second', arguments: '{"x":' } },
  ] } });
  await assert.rejects(collect(event + tools + done), { code: 'stream_cut' });
  const tail = frame({ delta: { tool_calls: [{ index: 1, function: { arguments: '1}' } }] } });
  await assert.rejects(collect(tools + tail + frame({ finish_reason: 'length' }) + done), { code: 'stream_cut' });
  assert.equal((await collect(tools + tail + done)).length, 2);
});
