'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict'),
  path = require('node:path'),
  fs = require('node:fs');
const sleep = require('node:timers/promises').setTimeout;
const { copyApp, seed, startServer, rm } = require('../test/helpers');
const { createTelegram } = require('../api/telegram');
const channels = [{ id: '@ChannelOne' }],
  id = -1001234567890;
function setup(t) {
  const dir = copyApp();
  seed(dir, {
    users: [
      { id: 'u1', login: 'anna' },
      { id: 'u2', login: 'max', plan: 'pro', until: Date.now() + 86400000 },
    ],
    sessions: { tok1: 'u1', tok2: 'u2' },
  });
  const store = require(path.join(dir, 'db'));
  t.after(() => {
    store.db.close();
    rm(dir);
  });
  return { dir, store };
}
const users = (n) => ({ from: { id: n }, chat: { id: n, type: 'private' } });
const start = (tg, k) => ({ message: { ...users(tg), text: '/start ' + k } });
const click = (tg, data) => ({ callback_query: { from: { id: tg }, id: 'button', data, message: users(tg) } });
const event = (tg, status) => ({ chat_member: { chat: { id }, new_chat_member: { user: { id: tg }, status } } });
const keyOf = (r) => new URL(r.url).searchParams.get('start');
async function fixture(t) {
  const { store } = setup(t);
  let now = Date.now(),
    out = [];
  const ops = {
    getMe: () => ({ id: 91, is_bot: true, username: 'PremierTestBot' }),
    getChat: (b) => ({
      type: 'channel',
      id: b.chat_id === '@ChannelTwo' ? id - 1 : id,
      username: 'ChannelOne',
      title: 'News',
    }),
    getChatMember: (b) => ({ user: { id: b.user_id }, status: b.user_id === 91 ? 'administrator' : 'member' }),
    sendMessage: (b) => out.push(b),
    answerCallbackQuery: () => true,
  };
  const tg = createTelegram({ store, clock: () => now, transport: (m, b) => ops[m](b) });
  await tg.init();
  await tg.save({ channels, seconds: 15, rev: 0 });
  const bind = async (uid = 'u1', tid = 123) => {
    await tg.update(start(tid, keyOf(tg.issue(uid))));
    const code = out.at(-1).reply_markup.inline_keyboard[0][0].callback_data;
    await tg.update(click(tid, code));
    return code;
  };
  return { tg, store, ops, out, bind, tick: (ms = 5000) => (now += ms) };
}
test('Start is single-use, private and bound to the confirming Telegram ID', async (t) => {
  const { tg, tick, out } = await fixture(t);
  const k = keyOf(tg.issue('u1'));
  const group = start(123, k);
  group.message.chat.type = 'group';
  await tg.update(group);
  assert.equal(out.length, 0);
  await tg.update(start(123, k));
  assert.match(out.at(-1).text, /anna/);
  const code = out.at(-1).reply_markup.inline_keyboard[0][0].callback_data;
  await tg.update(start(345, k));
  await tg.update(click(345, code));
  assert.equal(await tg.allowed('u1'), false);
  await tg.update(click(123, code));
  assert.equal(await tg.allowed('u1'), true);
  tick();
  await tg.update(click(123, code));
  assert.match(out.at(-1).text, /истекла/);
  await tg.update(start(123, keyOf(tg.issue('u2'))));
  assert.equal(tg.overview().conflicts, 1);
  assert.equal(await tg.allowed('u2'), false);
});
test('expired links and superseded requests never bind', async (t) => {
  const { tg, tick } = await fixture(t);
  let k = keyOf(tg.issue('u1'));
  assert.throws(() => tg.issue('u1'), { status: 429 });
  tick();
  const second = keyOf(tg.issue('u1'));
  await tg.update(start(123, k));
  tick(601000);
  await tg.update(start(123, second));
  assert.equal(tg.describe('u1').linked, false);
});
test('leave beats a stale in-flight success, rejoin verifies all channels', async (t) => {
  const { tg, ops, bind, tick } = await fixture(t);
  await bind();
  tick(16000);
  let done;
  const orig = ops.getChatMember;
  ops.getChatMember = () =>
    new Promise((resolve) => {
      done = resolve;
    });
  const a = tg.check('u1');
  await tg.update(event(123, 'left'));
  done({ status: 'member', user: { id: 123 } });
  assert.equal((await a).ok, false);
  assert.equal(tg.describe('u1').state, 'no');
  ops.getChatMember = orig;
  await tg.update(event(123, 'member'));
  assert.equal(await tg.allowed('u1'), true);
  await tg.save({ channels: [...channels, { id: '@ChannelTwo' }], seconds: 15, rev: 1 });
  ops.getChatMember = (b) => (b.chat_id === id - 1 ? { user: { id: 123 }, status: 'left' } : orig(b));
  assert.equal(await tg.allowed('u1'), false);
  assert.equal(tg.describe('u1').channels.filter((c) => c.missing).length, 1);
});
test('expiry, outage, no bot rights and settings conflicts fail closed', async (t) => {
  const { tg, ops, bind, tick } = await fixture(t);
  await bind();
  tick(16000);
  const orig = ops.getChatMember;
  ops.getChatMember = () => {
    throw Error();
  };
  assert.equal((await tg.check('u1')).state, 'error');
  assert.equal(await tg.allowed('u1'), false);
  tick(7000);
  ops.getChatMember = orig;
  assert.equal(await tg.allowed('u1'), true);
  await assert.rejects(tg.save({ rev: 0, channels, seconds: 30 }), { status: 409 });
  await assert.rejects(tg.save({ rev: 1, channels: [], seconds: 30 }), { status: 400 });
  ops.getChatMember = () => ({ status: 'member' });
  await assert.rejects(tg.save({ rev: 1, channels, seconds: 30 }), { status: 400 });
  await tg.update({ my_chat_member: event(91, 'left').chat_member });
  assert.equal(await tg.allowed('u1'), false);
});
test('account deletion retains ID for 30 days and then releases it', async (t) => {
  const { tg, store, bind, tick } = await fixture(t);
  await bind();
  store.users.remove('u1');
  tick();
  await tg.update(start(123, keyOf(tg.issue('u2'))));
  assert.equal(tg.overview().conflicts, 1);
  tick(31 * 86400000);
  await bind('u2');
  assert.equal(await tg.allowed('u2'), true);
});
test('server without bot: no API access, chat stays available, no anonymous link', async (t) => {
  const { dir } = setup(t);
  const s = await startServer(dir, { PROBE_MODELS: 'off', CLOUD_RUNNER: 'off' });
  try {
    const get = (p) => s.req('GET', p, { token: 'tok1' });
    assert.equal((await get('/chat')).status, 200);
    assert.equal((await get('/api/dev/state')).status, 503);
    assert.match((await get('/developers?lang=en')).text, /<html lang="en"/);
    assert.equal((await s.req('POST', '/api/dev/telegram/link')).status, 401);
    assert.notEqual((await get('/api/admin/telegram-api')).status, 200);
  } finally {
    await s.stop();
  }
});
test('HTTP, real gateway and polling: free + paid, old/new keys, unsubscription, recovery, admin reset', async (t) => {
  const { dir, store } = setup(t);
  const keys = require('../api/keys').createKeys(store),
    old = keys.create('u1', { name: 'old' }).key;
  store.kv.set('models', [
    {
      id: 'm1',
      name: 'Test Model',
      modelId: 'fake-1',
      baseUrl: 'http://127.0.0.1:1/v1',
      apiKey: 'test-only',
      plans: ['free', 'pro', 'max'],
      weight: 1,
    },
  ]);
  const paid = keys.create('u2', { name: 'paid' }).key;
  const queue = { member: false, updates: [] },
    write = () => fs.writeFileSync(dir + '/data/tg-sim.json', JSON.stringify(queue));
  write();
  const send = (u) => {
    queue.updates.push({ ...u, update_id: queue.updates.length + 1 });
    write();
  };
  const waitFor = async (fn) => {
    for (let i = 0; i < 100; i++) {
      const value = await fn();
      if (value) return value;
      await sleep(50);
    }
    throw Error('Timeout: ' + String(fn));
  };
  const s = await startServer(dir, {
    PROBE_MODELS: 'off',
    CLOUD_RUNNER: 'off',
    PREMIER_TG_API_BOT_TOKEN: 'test-only',
    NODE_OPTIONS: '--require="' + require.resolve('./fixtures/fake-telegram.cjs') + '"',
  });
  try {
    const get = (p, token = 'tok1') => s.req('GET', p, { token }),
      post = (p, body = {}, token = 'tok1') => s.req('POST', p, { token, body, headers: { Origin: s.base } }),
      models = (key = old) => s.req('GET', '/v1/models', { headers: { Authorization: 'Bearer ' + key } });
    const a = await s.req('POST', '/api/admin/login', { body: { password: 'Test-Admin-Pass-2026' } });
    assert.ok(a.json.token);
    const admin = (body, p = '/api/admin/telegram-api') =>
      s.req(body ? 'POST' : 'GET', p, { body, headers: { Authorization: 'Bearer ' + a.json.token } });
    const setup = await admin();
    assert.equal(setup.status, 200, setup.text);
    assert.equal(setup.json.bot, 'PremierMockBot');
    assert.ok(!setup.text.includes('test-only'));
    const saved = await admin({ rev: 0, channels, seconds: 30 });
    assert.equal(saved.status, 200, saved.text);
    for (const token of ['tok1', 'tok2']) {
      const page = await get('/developers', token);
      assert.match(page.text, /id="tg-gate"/);
      assert.doesNotMatch(page.text, /src="\/developers.js/);
      assert.equal((await post('/api/dev/keys', { name: 'before' }, token)).status, 403);
    }
    assert.equal((await models(paid)).status, 403);
    const cli = (await post('/api/connect/start', { client: 'codex' })).json;
    const approve = () => post('/api/dev/connect/' + cli.code, { action: 'approve' });
    assert.equal((await approve()).status, 403);
    const denied = await models();
    assert.equal(denied.status, 403, denied.text);
    assert.equal(denied.json.error.code, 'telegram_subscription_required');
    const requestTokens = (key, text) => s.req('POST', '/v1/messages/count_tokens', {
      headers: { Authorization: 'Bearer ' + key },
      body: { model: 'test-model', messages: [{ role: 'user', content: text }] },
    });
    const link = await post('/api/dev/telegram/link');
    assert.equal(link.status, 200, link.text);
    send(start(123, keyOf(link.json)));
    const sent = await waitFor(
      () =>
        fs.existsSync(dir + '/data/tg-out.ndjson') && fs.readFileSync(dir + '/data/tg-out.ndjson', 'utf8').trim(),
    );
    send(click(123, JSON.parse(sent).reply_markup.inline_keyboard[0][0].callback_data));
    const status = async () => (await get('/api/dev/telegram/status')).json;
    await waitFor(async () => (await status()).state === 'no');
    assert.equal((await models()).status, 403);
    queue.member = true;
    send(event(123, 'member'));
    await waitFor(async () => (await status()).ok);
    assert.match((await get('/developers')).text, /telegram-watch.js/);
    assert.equal((await models()).status, 200);
    const created = await post('/api/dev/keys', { name: 'new' });
    assert.equal(created.status, 201);
    const fresh = created.json.key;
    assert.equal((await models(fresh)).status, 200);
    assert.equal((await get('/api/dev/state', 'tok2')).status, 403);
    const beforeCLI = keys.list('u1').length;
    assert.equal((await approve()).status, 200);
    assert.equal(keys.list('u1').length, beforeCLI + 1);
    queue.member = false;
    send(event(123, 'left'));
    await waitFor(async () => (await status()).state === 'no');
    const poll = await s.req('POST', '/api/connect/poll', { body: { device: cli.device } });
    assert.deepEqual(poll.json, { status: 'denied' });
    assert.equal(keys.list('u1').length, beforeCLI);
    for (const k of [old, fresh]) {
      assert.equal((await models(k)).status, 403);
      const rejected = await requestTokens(k, 'a'.repeat(900000));
      assert.equal(rejected.status, 403);
      assert.equal(rejected.json.error.type, 'permission_error');
    }
    assert.equal((await get('/api/dev/state')).status, 403);
    assert.equal((await get('/chat')).status, 200);
    queue.member = true;
    send(event(123, 'member'));
    await waitFor(async () => (await status()).ok);
    assert.equal((await models()).status, 200);
    for (const k of [old, fresh]) {
      const resumed = await requestTokens(k, 'hello');
      assert.equal(resumed.status, 200, resumed.text);
      assert.ok(resumed.json.input_tokens > 0);
    }
    const paidLink = await post('/api/dev/telegram/link', {}, 'tok2');
    const messages = () =>
      fs
        .readFileSync(dir + '/data/tg-out.ndjson', 'utf8')
        .trim()
        .split('\n')
        .map((x) => JSON.parse(x));
    send(start(321, keyOf(paidLink.json)));
    const confirmPaid = await waitFor(() => messages().find((m) => m.chat_id === 321 && m.text.includes('max')));
    send(click(321, confirmPaid.reply_markup.inline_keyboard[0][0].callback_data));
    await waitFor(async () => (await models(paid)).status === 200);
    assert.equal((await get('/api/dev/state', 'tok2')).json.plan.id, 'pro');
    send(event(321, 'left'));
    await waitFor(async () => (await models(paid)).status === 403);
    assert.equal((await models()).status, 200);
    const reset = await admin({ login: 'anna', confirm: true }, '/api/admin/telegram-reset');
    assert.equal(reset.status, 200, reset.text);
    assert.equal((await models()).status, 401);
    assert.equal((await status()).linked, false);
  } finally {
    await s.stop();
  }
});
test('private channel requires an invite, rechecks on expiry without events, coalesces requests', async (t) => {
  const { tg, bind, ops, tick } = await fixture(t);
  const url = 'https://t.me/+InviteForTesting';
  ops.getChat = () => ({ type: 'channel', id, title: 'Private' });
  await assert.rejects(tg.save({ rev: 1, seconds: 15, channels: [{ id }] }), { status: 400 });
  await tg.save({ rev: 1, seconds: 15, channels: [{ id, url }] });
  await bind();
  assert.equal(tg.describe('u1').channels[0].url, url);
  let calls = 0;
  ops.getChatMember = (b) => {
    calls++;
    return { status: 'left', user: { id: b.user_id } };
  };
  tick(14999);
  assert.equal(await tg.allowed('u1'), true);
  assert.equal(calls, 0);
  tick(1);
  const states = await Promise.all(Array.from({ length: 40 }, () => tg.allowed('u1')));
  assert.equal(calls, 1);
  assert.ok(states.every((ok) => !ok));
  assert.equal(tg.describe('u1').state, 'no');
});
test('two pending confirmations for one Telegram ID issue only one binding', async (t) => {
  const { tg, out, tick } = await fixture(t);
  const codes = [];
  for (const uid of ['u1', 'u2']) {
    tick();
    await tg.update(start(555, keyOf(tg.issue(uid))));
    codes.push(out.at(-1).reply_markup.inline_keyboard[0][0].callback_data);
  }
  for (const code of codes) {
    tick();
    await tg.update(click(555, code));
  }
  assert.equal(tg.overview().stats.linked, 1);
  assert.equal(tg.overview().conflicts, 1);
  assert.equal(await tg.allowed('u1'), true);
  assert.equal(await tg.allowed('u2'), false);
});
test('bot rights loss during settings validation invalidates pending save', async (t) => {
  const { tg, ops, bind } = await fixture(t);
  await bind();
  let resolve, started;
  const barrier = new Promise((r) => {
    started = r;
  });
  ops.getChatMember = () =>
    new Promise((r) => {
      resolve = r;
      started();
    });
  const saving = tg.save({ rev: 1, channels, seconds: 30 });
  await barrier;
  await tg.update({ my_chat_member: event(91, 'left').chat_member });
  resolve({ status: 'administrator', user: { id: 91 } });
  await assert.rejects(saving, { status: 400 });
  assert.equal(tg.overview().rev, 1);
  assert.equal(await tg.allowed('u1'), false);
});
