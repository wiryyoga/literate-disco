'use strict';
// Редизайн, шаг 6 — страницы до продукта. Проверяет то, что отдаёт сервер: тарифы на главной видны без скриптов,
// а после входа через Google/GitHub страница входа получает признак «вход выполнен» и запасной переход в чат.
// node --test tests/core-landing.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { copyApp, seed, startServer, rm } = require('../test/helpers');
const seo = require('../seo');
const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('тарифы без скриптов: плиты приходят с сервера внутри <noscript>, на обоих языках', async (t) => {
  const dir = copyApp(); seed(dir);
  const s = await startServer(dir);
  t.after(async () => { await s.stop(); rm(dir); });
  const plans = (await s.req('GET', '/api/plans')).json.plans;
  assert.ok(plans.length >= 2);
  for (const [url, pick, free] of [['/', 'Выбрать ', 'Начать бесплатно'], ['/?lang=en', 'Choose ', 'Start for free']]) {
    const html = (await s.req('GET', url)).text;
    const m = html.match(/<div class="tiers rv( n4)?" id="tiers"><noscript>([\s\S]*?)<\/noscript><\/div>/);
    assert.ok(m, url + ': блок тарифов для страницы без скриптов');
    assert.equal(!!m[1], plans.length >= 4, url + ': четыре столбца только при четырёх тарифах');
    assert.equal(m[2].split('<div class="tier').length - 1, plans.length, url + ': плита на каждый открытый тариф');
    for (const p of plans) {
      assert.ok(m[2].includes(`<h3>${p.name}</h3>`), url + ': название ' + p.name);
      assert.ok(m[2].includes(p.price ? pick + p.name : free), url + ': кнопка ' + p.name);
    }
    assert.equal(m[2].split('class="btn pri"').length - 1, plans.filter((p) => p.tier === 1).length, url + ': раскалённая кнопка только у рекомендованного');
  }
  const en = (await s.req('GET', '/?lang=en')).text.match(/<noscript><div class="tier[\s\S]*?<\/noscript>/)[0];
  assert.ok(!/[А-Яа-яЁё]/.test(en), 'в английских плитах нет русского текста');
  assert.match(read('public/core/core-landing.css'), /\.tiers > noscript \{ display: contents; \}/);
});

test('тарифы без скриптов: текст экранируется, числа склоняются, пустой список не даёт <noscript>', () => {
  const tag = seo.plansTag('ru', [{ id: 'x', name: 'A<b>', price: 1290, days: 30, tier: 1, mult: 1.5, code: 21, sites: null, desc: '"д"' }]);
  assert.ok(tag.includes('<h3>A&lt;b&gt;</h3>') && tag.includes('&quot;д&quot;'));
  assert.ok(tag.includes('<span>Лимит ×1,5</span>') && tag.includes('21 запуск Python в день') && tag.includes('Сайты без ограничений'));
  assert.ok(seo.plansTag('ru', [{ id: 'y', name: 'B', price: 1, days: 30, tier: 1, mult: 3, code: 2, sites: 5 }]).includes('2 запуска Python в день'));
  assert.match(tag, /1\s290 ₽ <small>\/ 30 дней<\/small>/);
  const free = seo.plansTag('en', [{ id: 'f', name: 'Free', price: 0, tier: 0, base: true, mult: 1, code: 1, sites: 3 }]);
  assert.ok(free.includes('<span>Base limit</span>') && free.includes('1 Python run per day') && free.includes('3 websites per day'));
  assert.equal(seo.plansTag('ru', []), '<div class="tiers rv" id="tiers"></div>');
  for (const page of ['public/index.html', 'public/en/index.html']) assert.match(read(page), /<div class="tiers rv" id="tiers">\s*<\/div>/, page + ': место под тарифы');
});

// посетитель не видит ни чисел сообщений, ни Ultra-кредитов: дневной лимит — «Базовый лимит», «Лимит ×N» или «Без лимита»
const PLANS = [
  { id: 'free', name: 'Free', price: 0, tier: 0, base: true, mult: 1, code: 3, sites: 3, desc: '' },
  { id: 'pro', name: 'Pro', price: 390, days: 30, tier: 1, mult: 15, code: 50, sites: 30, desc: '' },
  { id: 'max', name: 'Max', price: 990, days: 30, tier: 2, mult: 50, code: null, sites: null, desc: '' },
  { id: 'ultra', name: 'Ultra', price: 6666, days: 30, tier: 3, unlimited: true, mult: null, ultra: true, strict: true, code: null, sites: null, desc: '' }];

test('тарифы на главной: первая строка плиты — дневной лимит без чисел, на обоих языках', () => {
  const first = (html) => [...html.match(/<div class="tiers rv n4" id="tiers"><noscript>([\s\S]*?)<\/noscript><\/div>/)[1].matchAll(/<ul><li><svg><use href="#i-check"\/><\/svg><span>([^<]*)<\/span>/g)].map((m) => m[1]);
  const ru = seo.landing(read('public/index.html'), 'ru', 'https://premier.test', PLANS), en = seo.landing(read('public/en/index.html'), 'en', 'https://premier.test', PLANS);
  assert.deepEqual(first(ru), ['Базовый лимит', 'Лимит ×15', 'Лимит ×50', 'Без лимита']);
  assert.deepEqual(first(en), ['Base limit', '×15 limit', '×50 limit', 'No limit']);
  // дробный множитель: запятая по-русски, точка по-английски; целые — как есть
  const frac = [{ id: 'a', name: 'A', price: 100, days: 30, tier: 1, mult: 1.5, code: 1, sites: 1 }, { id: 'b', name: 'B', price: 200, days: 30, tier: 2, mult: 1000, code: 1, sites: 1 }];
  assert.ok(seo.plansTag('ru', frac).includes('<span>Лимит ×1,5</span>') && seo.plansTag('ru', frac).includes('<span>Лимит ×1000</span>'));
  assert.ok(seo.plansTag('en', frac).includes('<span>×1.5 limit</span>') && seo.plansTag('en', frac).includes('<span>×1000 limit</span>'));
  for (const html of [ru, en]) {
    const tiers = html.match(/<noscript><div class="tier[\s\S]*?<\/noscript>/)[0];
    assert.ok(!/сообщени|кредит|messages?|credits?/i.test(tiers), 'в плитах нет сообщений и кредитов');
  }
  // плиты, которые рисует скрипт страницы из /api/plans, считают так же
  for (const [page, want, ultra] of [['public/index.html', ['Базовый лимит', 'Лимит ×15', 'Лимит ×50', 'Без лимита', 'Лимит ×1,5'], "if (p.ultra) f.splice(2, 0, 'Claude и другие Ultra-модели');"],
    ['public/en/index.html', ['Base limit', '×15 limit', '×50 limit', 'No limit', '×1.5 limit'], "if (p.ultra) f.splice(2, 0, 'Claude and other Ultra models');"]]) {
    const src = read(page), dayLim = new Function('return ' + src.match(/const dayLim = (\(p\) => [^\n]+);\n/)[1])();
    assert.deepEqual([...PLANS, { id: 'a', mult: 1.5 }].map(dayLim), want, page);
    assert.match(src, /const f = \[dayLim\(p\),/, page + ': дневной лимит — первая строка плиты');
    assert.ok(!src.includes(ultra), page + ': без старой классификации в карточке');
    assert.ok(!/\bmsgs\b|\.credits\b/.test(src), page + ': чисел сообщений и кредитов в коде страницы нет');
  }
  assert.ok(!/\bmsgs\b|\.credits\b|сообщени|кредит|messages?|credits?/i.test(read('seo.js')), 'seo.js: ни сообщений, ни кредитов');
});

test('тексты для посетителя: лимит — в процентах, без «сообщений» как единицы лимита и без Ultra-кредитов', () => {
  const unit = /\d\s*сообщени|сообщени[а-яё]*\s+(в день|на сегодня|без ограничений)|одно сообщение|по сообщению|(лимит[а-яё]*|больше|пакет[а-яё]*)\s+(на\s+)?сообщени|кредит/i;
  const unitEn = /\d\s*messages?|messages?\s+(a|per)\s+(day|step)|unlimited messages|one message|(limits? on|more) messages|credits?/i;
  const ru = read('public/index.html'), en = read('public/en/index.html');
  assert.ok(!unit.test(ru), 'public/index.html'); assert.ok(!unitEn.test(en), 'public/en/index.html');
  for (const p of ['public/login.html', 'public/terms.html', 'public/privacy.html', 'blog-seed.js']) assert.ok(!unit.test(read(p)), p);
  for (const p of ['public/en/login.html', 'public/en/privacy.html']) assert.ok(!unitEn.test(read(p)), p);
  // пояснение под тарифами
  assert.match(ru, /<p class="tnote rv">Дневной лимит показывается в процентах и обновляется каждый день в полночь по Москве\.[^<]*расходуют его быстрее\. Множители считаются от тарифа Free\.<\/p>/);
  assert.match(en, /<p class="tnote rv">Your daily limit is shown as a percentage and resets every day at midnight Moscow time\.[^<]*use it up faster\. Multipliers are relative to the Free plan\.<\/p>/);
  // FAQ — он же FAQPage для поисковиков
  const faq = (html, q) => seo.faqItems(html).find((x) => x.q === q).a;
  assert.match(faq(ru, 'Когда обновляются лимиты?'), /^Каждый день в полночь по Москве\. Дневной лимит показывается в процентах/);
  assert.match(faq(ru, 'Это правда бесплатно?'), /дневной лимит, а также лимиты на запуски Python и сайты/);
  assert.match(faq(ru, 'Чем отличаются тарифы?'), /в разы больший дневной лимит/);
  assert.match(faq(en, 'When do the limits reset?'), /^Every day at midnight Moscow time\. The daily limit is shown as a percentage/);
  assert.match(faq(en, 'Is it really free?'), /a daily limit, plus limits on Python runs and websites/);
  assert.match(faq(en, 'What is the difference between plans?'), /a daily limit many times larger/);
  assert.equal(seo.faqItems(ru).length, seo.faqItems(en).length, 'вопросов поровну на обоих языках');
  for (const [html, lang, bad] of [[ru, 'ru', unit], [en, 'en', unitEn]]) {
    const ld = seo.landing(html, lang, 'https://premier.test', PLANS).match(/<script type="application\/ld\+json">(\{"@context":"https:\/\/schema\.org","@type":"FAQPage"[\s\S]*?)<\/script>/);
    assert.ok(ld, lang + ': FAQPage в разметке'); assert.ok(!bad.test(JSON.parse(ld[1]).mainEntity.map((x) => x.acceptedAnswer.text).join(' ')), lang + ': FAQPage');
  }
  // соглашение и витрина дизайн-системы
  assert.ok(read('public/terms.html').includes('Конкретные лимиты (дневной лимит запросов к моделям, токены, публикации)'));
  for (const f of ['public/core/showcase.html', 'public/core/showcase.js']) { const s = read(f); assert.ok(s.includes('Использовано 95% дневного лимита') && !/Осталось \d+ сообщени/.test(s), f); }
});

test('страница «Pro на день — бесплатно» удалена: старые адреса ведут к тарифам, даже если файл остался на диске', async (t) => {
  for (const f of ['public/protrial.html', 'public/en/protrial.html', 'public/protrial.css', 'public/core/core-trial.css', 'public/core/core-trial.js', 'public/og-protrial.png', 'public/admin/v-protrial.js'])
    assert.ok(!fs.existsSync(path.join(root, f)), f + ' удалён');
  const dir = copyApp(); seed(dir);
  // обновление распаковывается поверх проекта: старый файл мог остаться на сервере
  fs.writeFileSync(path.join(dir, 'public/protrial.html'), '<title>Pro на день — бесплатно</title>');
  fs.writeFileSync(path.join(dir, 'public/en/protrial.html'), '<title>Free Pro Day</title>');
  const s = await startServer(dir);
  t.after(async () => { await s.stop(); rm(dir); });
  for (const [url, to] of [['/protrial.html', '/#pricing'], ['/en/protrial.html', '/?lang=en#pricing'], ['/protrial.html?utm_source=x', '/#pricing']]) {
    const r = await s.req('GET', url);
    assert.equal(r.status, 301, url); assert.equal(r.headers.get('location'), to, url); assert.ok(!r.text.includes('Pro'), url + ': старая страница не отдаётся');
  }
  for (const page of ['public/index.html', 'public/en/index.html']) assert.match(read(page), /<section id="pricing"/, page + ': раздел тарифов, куда ведёт переадресация');
  for (const url of ['/api/protrial/status', '/api/protrial/claim']) assert.equal((await s.req(url.endsWith('claim') ? 'POST' : 'GET', url, { token: 'tok1' })).status, 404, url);
});

test('LOGIN_FLIGHT=on: /login?in=1 отдаётся вошедшему с признаком и запасным переходом; по умолчанию — сразу чат', async (t) => {
  const dir = copyApp(), dir2 = copyApp(); seed(dir); seed(dir2);
  const s = await startServer(dir, { LOGIN_FLIGHT: 'on' }), off = await startServer(dir2);
  t.after(async () => { await s.stop(); await off.stop(); rm(dir); rm(dir2); });
  const arrived = await s.req('GET', '/login?in=1', { token: 'tok1' });
  assert.equal(arrived.status, 200);
  assert.match(arrived.text, /window\.IN=true<\/script>/);
  assert.equal(arrived.headers.get('refresh'), '2; url=/chat');
  // без сессии это обычная страница входа: признака и перехода нет
  const guest = await s.req('GET', '/login?in=1');
  assert.equal(guest.status, 200);
  assert.ok(!guest.text.includes('window.IN=true') && guest.headers.get('refresh') == null);
  // вошедший без признака по-прежнему уходит в чат сразу; без настройки — и с признаком тоже
  for (const [srv, url] of [[s, '/login'], [off, '/login?in=1'], [off, '/login']]) {
    const plain = await srv.req('GET', url, { token: 'tok1' });
    assert.equal(plain.status, 302); assert.equal(plain.headers.get('location'), '/chat');
  }
  assert.match(read('server.js'), /Location: LOGIN_FLIGHT \? '\/login\?in=1' : '\/chat'/);
  for (const page of ['public/login.html', 'public/en/login.html']) {
    const html = read(page);
    assert.match(html, /if \(window\.IN\) \{[\s\S]*?window\.premierIn = \(\) => location\.replace\('\/chat'\);/, page);
  }
  const js = read('public/core/core-login.js');
  assert.match(js, /LIMIT = 700/); assert.match(js, /const late = setTimeout\(go, LIMIT\)/, 'чат не ждёт Ядро дольше 700 мс');
  assert.match(js, /performance\.now\(\) > LIMIT\) return go\(\)/, 'Ядро появилось поздно — чат без полёта');
  assert.match(js, /d\.type === 'ready'/, 'полёт начинается, когда Ядро нарисовано');
  assert.match(js, /if \(still\(\) \|\| weak\) go\(\);/, 'при уменьшении движения и на слабом устройстве — сразу в чат');
});
