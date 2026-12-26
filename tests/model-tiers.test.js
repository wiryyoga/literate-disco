'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { copyApp, seed, startServer, rm } = require('../test/helpers');
const { pricing, applyPrice, restricted, weightOf, weeklyPricing, messageCost } = require('../model-tiers');

test('старые цены и доступ сохраняются, новые модели не получают классы',()=>{
  for(const [modelTier,base] of [['standard',1],['ultra',5],['advanced',2],['free',0]]){
    const m={modelTier};assert.equal(weightOf(m),base);assert.equal(messageCost(m),base);
    applyPrice(m,weeklyPricing({messageCost:8},m));assert.equal(weightOf(m),base);assert.equal(messageCost(m),8);
    assert.equal(restricted(m),modelTier==='ultra');assert.ok(!('modelTier' in m));
    applyPrice(m,weeklyPricing({messageCost:0},m));assert.equal(messageCost(m),0);
    applyPrice(m,weeklyPricing({messageCost:4},m));assert.equal(messageCost(m),4);
  }
  assert.equal(weightOf({ultra:true,modelTier:'standard'}),5);assert.equal(weightOf({ultra:true}),1);
  assert.equal(weightOf({weight:0}),1);assert.equal(weightOf(pricing({weight:0})),0);
  for(const weight of [null,1.33,-1,10001,'1'])assert.equal(pricing({weight}),null);
  for(const modelTier of ['free','advanced','invalid',['free']])assert.equal(pricing({modelTier}),null);
});

test('панель → бесплатная модель → чат, API и песочница при исчерпанном лимите', async (t) => {
  const dir = copyApp();
  seed(dir);
  const store = require(path.join(dir, 'db.js'));
  const provider = http.createServer((req, res) => {
    req.resume();
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    for (const [delta, finish_reason] of [[{ role: 'assistant', content: 'Demo answer' }, null], [{}, 'stop']]) {
      res.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] }) + '\n\n');
    }
    res.end('data: [DONE]\n\n');
  });
  await new Promise((resolve) => provider.listen(0, '127.0.0.1', resolve));
  const baseUrl = 'http://127.0.0.1:' + provider.address().port + '/v1';
  const s = await startVerified(dir);
  t.after(async () => {
    await s.stop();
    provider.closeAllConnections();
    provider.close();
    store.db.close();
    rm(dir);
  });
  const login = await s.req('POST', '/api/admin/login', { body: { password: 'Test-Admin-Pass-2026' } });
  assert.equal(login.status, 200);
  const headers = { Authorization: 'Bearer ' + login.json.token };
  const admin = (method, suffix, body) => s.req(method, '/api/admin/models' + suffix, { headers, body });
  const create = (name, opts) => admin('POST', '', { baseUrl, apiKey: 'demo', name, modelId: name, ...opts });
  const user = (url, body) => s.req(body ? 'POST' : 'GET', url, { token: 'tok1', body });
  const paid = await create('Metered', { weight: 20 });
  assert.equal(paid.status, 200);
  assert.equal(paid.json.modelTier, undefined);
  const free = (await create('Everyday', { weight: 0, plans: ['free'] })).json;
  assert.deepEqual([free.modelTier, free.weight, free.ultra], [undefined, 0, undefined]);
  assert.equal((await create('Invalid', { modelTier: 'typo' })).status, 400);
  const bulk = { fromId: free.id, plans: ['pro'], models: [{ modelId: 'pro-only' }] };
  assert.equal((await admin('POST', '/bulk', { ...bulk, weight: 0 })).json.added, 1);
  assert.equal((await admin('POST', '/bulk', { ...bulk, modelTier: 'unknown' })).status, 400);
  const models = (await user('/api/models')).json;
  assert.deepEqual(models.map(m => m.free), [false, true, true]);
  assert.ok(models.every(m => !('modelTier' in m) && !('weight' in m) && !('apiKey' in m)));
  const state = async () => (await user('/api/dev/state')).json;
  const key = (await user('/api/dev/keys', { name: 'Daily', req_cap: 1 })).json.key;
  const messages = [{ role: 'user', content: 'hello' }];
  const api = (model, k = key) => s.req('POST', '/v1/chat/completions', { headers: { Authorization: 'Bearer ' + k }, body: { model, messages } });
  const chat = (model, extra = {}) => user('/api/chat', { model, messages, ...extra });
  assert.equal((await api(paid.json.slug)).status, 200);
  assert.equal((await state()).usage.pct, 100);
  assert.equal((await api(paid.json.slug)).status, 429);
  assert.equal((await chat(paid.json.id, { modelTier: 'free' })).status, 402);
  const restricted = (await user('/api/dev/keys', { name: 'Restricted', models: [paid.json.slug] })).json.key;
  assert.equal((await api(free.slug, restricted)).status, 403);
  assert.equal((await api('pro-only')).status, 403);
  assert.equal((await chat(models[2].id)).status, 402);
  for (const result of [await api(free.slug), await chat(free.id), await user('/api/dev/playground', { model: free.slug, messages })]) {
    assert.equal(result.status, 200);
    assert.match(result.text, /Demo answer/);
  }
  const info = await state();
  const f = info.models.find(m => m.id === free.slug);
  assert.deepEqual([f.available, f.cost_pct, f.free, info.usage.pct], [true, 0, true, 100]);
  const dailyKey = info.keys.find(k => k.name === 'Daily');
  assert.equal(dailyKey.today_metered, 1);
  assert.ok(dailyKey.requests_today > dailyKey.today_metered);
  const traffic = (await user('/api/dev/usage?days=1')).json.by_model.find(m => m.model === free.slug);
  assert.equal(traffic.pct, 0);
  assert.ok(traffic.requests >= 2);
  const patch = (body) => admin('PATCH', '/' + free.id, body);
  assert.equal((await patch({ modelTier: null })).status, 400);
  assert.equal((await patch({weight:6})).json.weight,6);
  assert.equal((await patch({modelTier:'ultra'})).status,400);
  assert.equal((await patch({weight:2.5})).json.weight,2.5);
  assert.equal((await api(free.slug)).status,429);
  await patch({plans:['pro']});assert.equal((await api(free.slug)).status,403);
  const restored=(await patch({weight:0,plans:['free']})).json;
  assert.deepEqual([restored.weight,restored.plans],[0,['free']]);
  assert.equal((await api(free.slug)).status,200);
});

function startVerified(dir,opts={}){return startServer(dir,port=>({...typeof opts==='function'?opts(port):opts,NODE_OPTIONS:'--require="'+require.resolve('../tests/fixtures/verified-telegram.cjs')+'"'}));}
