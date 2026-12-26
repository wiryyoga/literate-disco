'use strict';
// Local browser smoke test. No Telegram or model provider requests.
const pp = require('puppeteer-core'),
  fs = require('node:fs'),
  assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const { copyApp, seed, startServer, rm } = require('../test/helpers');
async function run() {
  const dir = copyApp();
  let s, b;
  try {
    seed(dir);
    const queue = { member: false, updates: [] },
      file = dir + '/data/tg-sim.json';
    const write = () => {
      fs.writeFileSync(file + '.tmp', JSON.stringify(queue));
      fs.renameSync(file + '.tmp', file);
    };
    write();
    const emit = (u) => {
      queue.updates.push({ ...u, update_id: queue.updates.length + 1 });
      write();
    };
    s = await startServer(dir, {
      PROBE_MODELS: 'off',
      AGENT_CHECK: 'off',
      CLOUD_RUNNER: 'off',
      PREMIER_TG_API_BOT_TOKEN: 'test-only',
      NODE_OPTIONS: '--require="' + require.resolve('../tests/fixtures/fake-telegram.cjs') + '"',
    });
    const args = process.env.CHROMIUM_SERVERLESS === '1' ? require('@sparticuz/chromium').args : [];
    b = await pp.launch({ executablePath: process.env.CHROME_BIN, headless: true, args });
    const errors = [];
    async function tab(width) {
      const p = await b.newPage();
      p.setDefaultTimeout(20000);
      p.on('pageerror', (e) => {
        errors.push(e.message);
        console.error('PAGE', e.message);
      });
      p.on('error', (e) => console.error('BROWSER', e.message));
      await p.setViewport({ width, height: 810, isMobile: width < 600, hasTouch: width < 600 });
      await p.setRequestInterception(true);
      p.on('request', (r) =>
        r.url().startsWith(s.base + '/') || r.url().startsWith('data:') ? r.continue() : r.abort(),
      );
      return p;
    }
    const admin = await tab(1200);
    await admin.goto(s.base + '/panelp#api', { waitUntil: 'domcontentloaded' });
    await admin.waitForSelector('#pw');
    await admin.type('#pw', 'Test-Admin-Pass-2026');
    await admin.click('#lbtn');
    await admin.waitForSelector('#tgList input');
    await admin.type('#tgList input', '@ChannelOne');
    await admin.click('#tgSave');
    await admin.waitForFunction(() => document.querySelector('#tgOptions')?.open === false);
    console.log('admin: saved');
    await admin.close();
    await b.defaultBrowserContext().setCookie({ name: 'premier_session', value: 'tok1', url: s.base });
    const from = { id: 123 },
      chat = { id: 123, type: 'private' };
    const member = (status) => {
      queue.member = status === 'member';
      emit({ chat_member: { chat: { id: -1001234567890 }, new_chat_member: { user: from, status } } });
    };
    let linked = false;
    for (const [width, lang] of [
      [320, 'ru'],
      [390, 'en'],
      [1280, 'ru'],
    ]) {
      const p = await tab(width);
      await p.goto(s.base + '/developers?lang=' + lang, { waitUntil: 'domcontentloaded' });
      await p.waitForSelector('#go', { visible: true });
      const fits = async () =>
        assert.ok(
          await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
          'overflow ' + width,
        );
      await fits();
      assert.equal(await p.$eval('html', (e) => e.lang), lang);
      console.log(width, lang, await p.$eval('#go', (a) => a.textContent));
      if (!linked) {
        await p.click('#go');
        await p.waitForSelector('#open', { visible: true });
        const url = new URL(await p.$eval('#open', (a) => a.href));
        assert.equal(url.pathname, '/PremierMockBot');
        const key = url.searchParams.get('start');
        assert.equal(key.length, 32);
        emit({ message: { from, chat, text: '/start ' + key } });
        const out = dir + '/data/tg-out.ndjson';
        for (let i = 0; i < 100 && !fs.existsSync(out); i++) await wait(50);
        const sent = JSON.parse(fs.readFileSync(out, 'utf8').trim().split('\n')[0]);
        assert.match(sent.text, /anna/);
        emit({
          callback_query: {
            from,
            message: { chat },
            data: sent.reply_markup.inline_keyboard[0][0].callback_data,
            id: 'b',
          },
        });
        linked = true;
      }
      const locked = async () => {
        await p.waitForSelector('#channels a', { visible: true });
        await fits();
        assert.equal(await p.$eval('#channels a', (a) => a.href), 'https://t.me/ChannelOne');
      };
      const unlocked = async () => {
        await p.waitForSelector('script[src*="telegram-watch"]');
        await p.waitForFunction(
          () => document.readyState === 'complete' && !document.body.hidden && !document.getElementById('tg-gate'),
        );
      };
      await locked();
      member('member');
      await unlocked();
      console.log(width, 'unlocked');
      member('left');
      await locked();
      console.log(width, 'blocked on leave');
      if (width === 1280) {
        member('member');
        await unlocked();
        console.log('restored');
      }
      await p.close();
    }
    assert.deepEqual(errors, []);
    console.log('PASS');
  } finally {
    try {
      await b?.close();
    } finally {
      await s?.stop();
      rm(dir);
    }
  }
}
run().catch((e) => {
  console.error(e.stack);
  process.exitCode = 1;
});
