'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { copyApp, seed, startServer, rm } = require('../test/helpers');
const { messageCost, publicPricing, weeklyPricing, weightOf } = require('../model-tiers');

test('weekly model prices: integers, explicit free tier, effort factors and rounding', () => {
  const m = { think: 'effort', weight: 1.3 };
  assert.equal(messageCost(m), 2);
  Object.assign(m, weeklyPricing({ messageCost: 3 }, m));
  assert.equal(weightOf(m), 1.3);
  assert.deepEqual(publicPricing(m), { messageCost: 3,
    messageCosts: { none: 3, minimal: 3, low: 3, medium: 3, high: 5, xhigh: 6 } });
  assert.equal(messageCost({ ...m, think: 'thinking' }, 'high'), 3);
  assert.equal(messageCost({ ...m, modelTier: 'free' }, 'xhigh'), 0);
  assert.equal(messageCost({ ...m, effortMultipliers: false }, 'xhigh'), 3);
  Object.assign(m, weeklyPricing({ messageCost: 100, effortMultipliers: { low: 0, high: 1.1, xhigh: 2.001 } }, m));
  assert.equal(messageCost(m, 'low'), 1);
  assert.equal(messageCost(m, 'high'), 110);
  assert.equal(messageCost(m, 'xhigh'), 201);
  const oldUltra = { ultra: true };
  Object.assign(oldUltra, weeklyPricing({ messageCost: 7 }, oldUltra));
  assert.equal(weightOf(oldUltra), 1);
  assert.equal(messageCost(oldUltra), 7);
  for (const messageCost of [null, -1, 1.5, '2']) assert.equal(weeklyPricing({ messageCost }), null);
  for (const effortMultipliers of [[], true, { bogus: 2 }, { high: -1 }, { medium: '2' }, { high: Infinity }])
    assert.equal(weeklyPricing({ effortMultipliers }), null);
});

test('weekly admin → model card → chat and API: pay only for accepted effort, one API key request per retry chain', async t => {
  const root = copyApp(), efforts = [];
  seed(root, { users: [{ id: 'u1', login: 'anna' }, { id: 'u2', login: 'maria' }], sessions: { tok1: 'u1', tok2: 'u2' } });
  const provider = http.createServer(async (req, res) => {
    let raw = '';
    for await (const part of req) raw += part;
    const body = JSON.parse(raw || '{}');
    if (!body.stream) return res.end(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
    if (body.messages.some(m => m.content === 'hello weekly')) efforts.push(body.reasoning_effort);
    if (body.reasoning_effort === 'xhigh') {
      res.writeHead(422);
      return res.end('unsupported reasoning_effort');
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content: 'Example answer' }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n');
  });
  let s;
  t.after(async () => { await s?.stop(); provider.closeAllConnections(); provider.close(); rm(root); });
  await new Promise(ok => provider.listen(0, '127.0.0.1', ok));
  s = await startVerified(root, { PREMIER_WEEKLY_LIMITS: '1', CLOUD_RUNNER: 'off' });
  const login = await s.req('POST', '/api/admin/login', { body: { password: 'Test-Admin-Pass-2026' } });
  const admin = (method, suffix, body) => s.req(method, '/api/admin/models' + suffix,
    { headers: { Authorization: 'Bearer ' + login.json.token }, body });
  const create = (name, opts) => admin('POST', '', { name, modelId: name, think: 'effort', apiKey: 'test',
    baseUrl: 'http://127.0.0.1:' + provider.address().port, ...opts });
  const paid = (await create('Paid', { messageCost: 3, weight: 7, card: { defaultLevel: 'high' } })).json;
  const free = (await create('Free', { messageCost: 0 })).json;
  assert.equal(paid.effortMultipliers.high, 1.5);
  const patch = body => admin('PATCH', '/' + paid.id, body);
  assert.equal((await patch({ messageCost: 4.2 })).status, 400);
  assert.equal((await patch({ effortMultipliers: { high: -1 } })).status, 400);
  let token = 'tok1';
  const user = (path, body) => s.req(body ? 'POST' : 'GET', path, { token, body });
  const price = async model => (await user('/api/models')).json.find(m => m.id === model.id);
  const card = await price(paid);
  assert.equal(card.messageCost, 3);
  assert.equal(card.messageCosts[card.effortDefault], 5);
  assert.equal(card.messageCosts.xhigh, 6);
  assert.equal(card.effortMultipliers, undefined);
  assert.equal((await price(free)).messageCosts.xhigh, 0);
  const prior = 56; // Both chat and API requests must succeed past the former cap.
  assert.equal((await s.req('POST', '/api/admin/usage', {
    headers: { Authorization: 'Bearer ' + login.json.token }, body: { uid: 'u1', action: 'take', amount: prior }
  })).status, 200);
  const state = async () => (await user('/api/dev/state')).json;
  const used = async n => {
    const { usage } = await state();
    assert.equal(usage.used, prior + n);
  };
  const messages = [{ role: 'user', content: 'hello weekly' }];
  let i = 0;
  const chat = (model, effort) => user('/api/chat', { model: model.id, effort, messages, mid: 'weekly' + ++i });
  assert.equal((await chat(paid, 'auto')).status, 200);
  await used(5);
  const fallback = await chat(paid, 'xhigh');
  assert.match(fallback.text, /effortFallback/);
  assert.match(fallback.text, /Example answer/);
  await used(8);
  assert.deepEqual(efforts.splice(0), ['high', 'xhigh', undefined]);
  assert.equal((await chat(free, 'high')).status, 200);
  assert.deepEqual(efforts.splice(0), ['high']);
  await used(8);

  assert.equal((await patch({ messageCost: 5, effortMultipliers: { high: 1.25 } })).status, 200);
  assert.equal((await price(paid)).messageCosts.high, 7);
  const key = (await user('/api/dev/keys', { name: 'Daily', req_cap: 2 })).json.key;
  const api = (path, body) => s.req('POST', '/v1/' + path, { headers: { Authorization: 'Bearer ' + key }, body: { model: paid.slug, ...body } });
  assert.equal((await api('chat/completions', { messages, reasoning_effort: 'none', reasoning: { effort: 'high' } })).status, 400);
  assert.equal((await api('chat/completions', { messages, reasoning_effort: 'high' })).status, 200);
  await used(15);
  const retry = await api('responses', { input: 'hello weekly', reasoning: { effort: 'xhigh' } });
  assert.equal(retry.status, 200, retry.text);
  assert.match(retry.text, /Example answer/);
  assert.deepEqual(efforts, ['high', 'xhigh', undefined]);
  await used(20);
  assert.equal((await state()).keys[0].today_metered, 2);
  const capped = await api('chat/completions', { messages });
  assert.equal(capped.status, 429);
  assert.match(capped.json.error.message, /API key.*limit of 2 requests.*resets on \d+ [A-Za-z]+ \d{4} at 00:00 Moscow time/);
  assert.doesNotMatch(capped.json.error.message, /week|daily|monday/i);
  assert.equal((await api('chat/completions', { model: free.slug, messages, reasoning_effort: 'high' })).status, 200);
  await used(20);

  assert.equal((await patch({ effortMultipliers: false })).json.effortMultipliers, false);
  assert.equal((await price(paid)).messageCosts.high, 5);
  assert.equal((await chat(paid, 'high')).status, 200);
  await used(25);

  await s.stop();
  s = await startVerified(root, { CLOUD_RUNNER: 'off' });
  token = 'tok2'; // У первого пользователя расход за сутки уже превышает старые 20 сообщений.
  assert.equal((await price(paid)).messageCosts, undefined);
  assert.equal((await price(paid)).messageCost, undefined);
  assert.equal((await chat(paid, 'high')).status, 200);
  assert.equal((await state()).usage.pct, 35); // legacy: 7 из 20
});

function startVerified(dir,opts={}){return startServer(dir,port=>({...typeof opts==='function'?opts(port):opts,NODE_OPTIONS:'--require="'+require.resolve('../tests/fixtures/verified-telegram.cjs')+'"'}));}
