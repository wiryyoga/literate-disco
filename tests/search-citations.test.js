'use strict';
// Поиск Яндекса (Yandex Search API) и сноски на источники в ответе: [1] в тексте — ссылка на источник под ответом.
// Запуск: npm test (или node --test tests/search-citations.test.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const net = require('node:net');
const vm = require('node:vm');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const web = require('../web');
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

const doc = (url, title, passages, headline = '') => `<group><categ attr="d" name="x"/><doccount>1</doccount><doc id="Z"><url>${url}</url><domain>x</domain><title>${title}</title>${headline ? `<headline>${headline}</headline>` : ''}${passages.length ? `<passages>${passages.map((p) => `<passage>${p}</passage>`).join('')}</passages>` : ''}</doc></group>`;
const XML = `<?xml version="1.0" encoding="utf-8"?><yandexsearch version="1.0"><response date="20261129T120000"><results><grouping attr="d" mode="deep">${[
  doc('https://cbr.ru/currency_base/daily/?a=1&amp;b=2', 'Курс <hlword>доллара</hlword> ЦБ РФ', ['Официальный курс <hlword>доллара</hlword> на сегодня', 'Динамика за неделю']),
  doc('https://www.rbc.ru/quote', 'РБК Quote', [], 'Котировки &quot;онлайн&quot;'),
  doc('https://ria.ru/economy/', 'РИА Новости', ['Рубль укрепился']),
  doc('ftp://bad.example/x', 'Не веб', ['x']),
].join('')}</grouping></results></response></yandexsearch>`;

test('Яндекс: разбор XML — адрес, заголовок без подсветки, пассажи; без пассажей берётся headline', () => {
  const r = web.parseYandex(XML);
  assert.deepEqual(r.map((x) => x.url), ['https://cbr.ru/currency_base/daily/?a=1&b=2', 'https://www.rbc.ru/quote', 'https://ria.ru/economy/'], 'только http(s), сущности раскрыты');
  assert.equal(r[0].title, 'Курс доллара ЦБ РФ');
  assert.equal(r[0].snippet, 'Официальный курс доллара на сегодня … Динамика за неделю');
  assert.equal(r[1].snippet, 'Котировки "онлайн"');
  assert.equal(web.parseYandex(XML, 2).length, 2, 'не больше запрошенного числа результатов');
});

test('Яндекс: «ничего не найдено» — пустой список, остальные ошибки — понятный текст', () => {
  assert.deepEqual(web.parseYandex('<yandexsearch><response><error code="15">Искомая комбинация слов нигде не встречается</error></response></yandexsearch>'), []);
  assert.throws(() => web.parseYandex('<yandexsearch><response><error code="32">Лимит запросов исчерпан</error></response></yandexsearch>'), /Яндекс: Лимит запросов исчерпан/);
});

test('Яндекс: запрос — ключ в заголовке, русский поиск, каталог только если задан; 403 объясняет, что проверить', async (t) => {
  const real = global.fetch, calls = [];
  t.after(() => { global.fetch = real; });
  global.fetch = async (url, o) => { calls.push({ url, o, body: JSON.parse(o.body) }); return { ok: true, status: 200, json: async () => ({ rawData: Buffer.from(XML).toString('base64') }) }; };
  const r = await web.search({ provider: 'yandex', key: 'AQVN-test', folder: 'b1gfolder' }, 'курс доллара', 2);
  assert.equal(r.length, 2); assert.equal(r[0].title, 'Курс доллара ЦБ РФ');
  assert.equal(calls[0].url, 'https://searchapi.api.cloud.yandex.net/v2/web/search');
  assert.equal(calls[0].o.headers.Authorization, 'Api-Key AQVN-test');
  assert.deepEqual(calls[0].body, { query: { searchType: 'SEARCH_TYPE_RU', queryText: 'курс доллара' }, groupSpec: { groupMode: 'GROUP_MODE_DEEP', groupsOnPage: 2, docsInGroup: 1 }, l10n: 'LOCALIZATION_RU', responseFormat: 'FORMAT_XML', folderId: 'b1gfolder' });
  await web.search({ provider: 'yandex', key: 'k' }, 'x');
  assert.ok(!('folderId' in calls[1].body), 'без каталога поле не отправляется');
  global.fetch = async () => ({ ok: false, status: 403, json: async () => ({}) });
  await assert.rejects(web.search({ provider: 'yandex', key: 'k' }, 'x'), /Яндекс 403 — проверьте API-ключ/);
  assert.ok(web.PROVIDERS.yandex && web.KEYED.includes('yandex'), 'Яндекс есть в списке поисковиков и требует ключ');
});

test('источники: номер закреплён за адресом; под ответом — только те, на которые есть сноски', () => {
  const s = web.createSources();
  assert.equal(s.add('А', 'https://a.ru/', 'первый  сниппет'), 1);
  assert.equal(s.add('Б', 'https://b.ru/', 'второй'), 2);
  assert.equal(s.add('А ещё раз', 'https://a.ru/'), 1, 'тот же адрес — тот же номер');
  assert.equal(s.add('В', 'https://c.ru/'), 3);
  assert.equal(s.add('', ''), 0);
  assert.equal(web.formatResults([{ n: 3, title: 'В', url: 'https://c.ru/', snippet: 'с' }]), '[3] В\nhttps://c.ru/\nс', 'модель видит сквозной номер');
  assert.deepEqual(s.live(), [{ n: 1, title: 'А', url: 'https://a.ru/' }, { n: 2, title: 'Б', url: 'https://b.ru/' }, { n: 3, title: 'В', url: 'https://c.ru/' }], 'пока ответ пишется — без сниппетов');
  assert.deepEqual(s.final('Факт [1]. Ещё факт [3, 1] и несуществующий [9].').map((x) => x.n), [1, 3]);
  assert.equal(s.final('Факт [1].')[0].snippet, 'первый сниппет');
  assert.deepEqual(s.final('Ответ без сносок').map((x) => x.n), [1, 2, 3], 'сносок нет — показываем найденное, как раньше');
  const many = web.createSources(); for (let i = 0; i < 40; i++) many.add('t' + i, 'https://x.ru/' + i);
  assert.equal(many.final('без сносок').length, 12);
});

// клиентская часть — в изолированном vm, как в tests/chat-visual.test.js
function client(lang) {
  const ctx = { console: { log() {}, warn() {} }, Map, Set, Date, Math, String, RegExp, Number, URL };
  ctx.document = { documentElement: { lang }, getElementById: () => null, querySelector: () => null, head: { appendChild() {} }, createElement: () => ({}) };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext("const esc = (s) => String(s).replace(/[&<>\"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;' }[c]));", ctx);
  vm.runInContext(read('public/js/02a-rich.js'), ctx);
  const dir = lang === 'en' ? 'public/en/js/' : 'public/js/';
  const arch = read(dir + '03-archives.js'), a = arch.indexOf('const inline'), b = arch.indexOf('\n}\n', arch.indexOf('function block(t)')) + 3;
  vm.runInContext(arch.slice(a, b), ctx);
  const render = read(dir + '04-render.js');
  vm.runInContext(render.slice(render.indexOf('function srcHtml(m)'), render.indexOf('function renderSend()')) + render.match(/const host = .*\n/)[0], ctx);
  ctx.SRC = [{ n: 1, title: 'ЦБ "курс"', url: 'https://cbr.ru/a?x=1&y=2', snippet: 'Официальный курс' }, { n: 3, title: 'РБК', url: 'https://www.rbc.ru/' }, { n: 4, title: 'Плохой', url: 'javascript:alert(1)' }];
  // md() из 02-markdown.js делает то же самое: кладёт источники на время разбора
  const md = (text, withSources = true) => vm.runInContext(`MD_CITES = ${withSources ? 'citeMap(SRC)' : 'null'}; try { block(${JSON.stringify(text)}) } finally { MD_CITES = null }`, ctx);
  return { md, srcHtml: (m) => vm.runInContext(`srcHtml(${JSON.stringify(m)})`, ctx) };
}

for (const lang of ['ru', 'en']) {
  test(`сноски (${lang}): [1] и [1, 3] — ссылки на источники; код, индексы и чужие номера не трогаем`, () => {
    const { md } = client(lang);
    const h = md('Курс вырос [1]. Подробности[1, 3] и **жирно** [3].');
    assert.equal((h.match(/class="cite"/g) || []).length, 4);
    assert.match(h, /<a class="cite" href="https:\/\/cbr\.ru\/a\?x=1&amp;y=2" target="_blank" rel="noopener" data-core-tip="ЦБ &quot;курс&quot; — Официальный курс">1<\/a>/);
    assert.match(h, /<a class="cite" href="https:\/\/www\.rbc\.ru\/"[^>]*data-core-tip="РБК">3<\/a>/);
    assert.match(h, /<strong>жирно<\/strong>/);
    assert.equal(md('Нет такого [2] и [1, 2], массив arr[1], код `x[1]`'), '<p>Нет такого [2] и [1, 2], массив arr[1], код <code>x[1]</code></p>');
    assert.doesNotMatch(md('Опасный адрес [4]'), /<a /, 'источник не с http(s) ссылкой не становится');
    assert.match(md('[1](https://a.b/c)'), /^<p><a href="https:\/\/a\.b\/c" target="_blank" rel="noopener">1<\/a><\/p>$/, 'обычная Markdown-ссылка остаётся ссылкой');
    assert.equal(md('Курс вырос [1].', false), '<p>Курс вырос [1].</p>', 'у сообщения без источников текст не меняется');
    assert.match(md('| а | б |\n|---|---|\n| факт [1] | - |\n\n- пункт [3]'), /<td>факт <a class="cite"[\s\S]*<li>пункт <a class="cite"/, 'в таблицах и списках тоже');
  });

  test(`источники под ответом (${lang}): номера совпадают со сносками, старые сообщения без номеров работают`, () => {
    const { srcHtml } = client(lang), nums = (h) => [...h.matchAll(/<b>(\d+)<\/b>/g)].map((x) => +x[1]);
    const sources = [{ n: 1, title: 'ЦБ', url: 'https://cbr.ru/', snippet: 'Курс' }, { n: 2, title: 'РБК', url: 'https://www.rbc.ru/' }, { n: 3, title: 'РИА', url: 'https://ria.ru/' }];
    const h = srcHtml({ t: 'Факт [3]. Ещё [1].', sources });
    assert.deepEqual(nums(h), [1, 3], 'только процитированные, с теми же номерами');
    assert.match(h, /data-core-tip="ЦБ — Курс"><b>1<\/b><span>cbr\.ru<\/span>/);
    assert.deepEqual(nums(srcHtml({ t: 'Без сносок', sources })), [1, 2, 3]);
    assert.deepEqual(nums(srcHtml({ t: 'Старый ответ', sources: [{ title: 'А', url: 'https://a.ru/' }, { title: 'Б', url: 'https://b.ru/' }] })), [1, 2], 'у старых сообщений номер — по порядку');
    assert.equal(srcHtml({ t: 'x', sources: [] }), '');
  });
}

test('страницы чата (RU и EN): источники передаются в разбор текста, версии файлов подняты', () => {
  for (const pre of ['public/', 'public/en/']) {
    assert.match(read(pre + 'js/04-render.js'), /md\(stripLog\([^\n]*?m\.id, m\.sources\)/, pre + ': готовое сообщение');
    assert.match(read(pre + 'js/05-chat.js'), /md\(vis, msg\.id, msg\.sources\)/, pre + ': сообщение, которое пишется');
    assert.match(read(pre + 'js/02-markdown.js'), /function md\(src, mid, sources\) \{\n\s*MD_CITES = citeMap\(sources\);/, pre);
    const html = read(pre + 'chat.html');
    assert.match(html, /\/core\/core-chat\.css\?v=\d+"/); assert.match(html, /\/js\/02a-rich\.js\?v=7"/);
  }
  const versii = ['public/', 'public/en/'].map((p) => (read(p + 'chat.html').match(/\/core\/core-chat\.css\?v=(\d+)"/) || [])[1]);
  assert.ok(versii[0] && versii[0] === versii[1], 'версия core-chat.css должна быть одинаковой на RU и EN: ' + JSON.stringify(versii));
  assert.match(read('public/core/core-chat.css'), /\.core \.md \.cite\{/);
});

/* ---------- веб-чат целиком: настоящий server.js, поддельные модель и поиск Яндекса ---------- */
test('чат: поиск Яндекса → модель видит номера источников, вкладка получает их по ходу ответа, под ответом — процитированные', { timeout: 90000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'premier-cite-'));
  const st = { search: [], model: [] };
  const fake = http.createServer((req, res) => {
    if (req.method !== 'POST') { res.writeHead(405); return res.end(); }
    let raw = ''; req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = JSON.parse(raw || '{}');
      if (req.url === '/yandex') { st.search.push({ auth: req.headers.authorization, body }); res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ rawData: Buffer.from(XML).toString('base64') })); }
      st.model.push(body);
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const send = (o) => res.write('data: ' + JSON.stringify(o) + '\n\n'), done = () => { res.write('data: [DONE]\n\n'); res.end(); };
      if ((body.messages || []).some((m) => m.role === 'tool')) { send({ choices: [{ index: 0, delta: { content: 'Курс вырос [1]. Рубль укрепился [3].' }, finish_reason: null }] }); return done(); }
      send({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'web_search', arguments: JSON.stringify({ query: 'курс доллара' }) } }] }, finish_reason: null }] });
      send({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] }); done();
    });
  });
  const fakeUrl = await new Promise((ok) => fake.listen(0, '127.0.0.1', () => ok('http://127.0.0.1:' + fake.address().port)));
  let child, store;
  t.after(async () => {
    if (child && child.exitCode === null) { child.kill('SIGTERM'); await Promise.race([new Promise((r) => child.once('exit', r)), delay(6000)]); if (child.exitCode === null) child.kill('SIGKILL'); }
    if (store) store.db.close();
    fake.closeAllConnections?.(); await new Promise((ok) => fake.close(() => ok()));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  fs.cpSync(root, dir, { recursive: true, filter: (src) => {
    const rel = path.relative(root, src), top = rel.split(path.sep)[0];
    return !rel || ['public', 'locales', 'desktop', 'api', 'admin'].includes(top) || (!rel.includes(path.sep) && !top.startsWith('.') && /\.(js|json)$/.test(top));
  } });
  store = require(path.join(dir, 'db.js'));
  store.users.put({ id: 'u1', login: 'u1', email: 'u1@example.invalid', plan: 'max', until: Date.now() + 864e5, created: new Date().toISOString() });
  const token = crypto.randomBytes(32).toString('hex'); store.sessions.put(sha(token), 'u1', Date.now() + 3600e3);
  store.kv.set('models', [{ id: 'm1', name: 'Fake', modelId: 'fake-1', baseUrl: fakeUrl + '/v1', apiKey: 'sk-fake-upstream-key', plans: ['free', 'pro', 'max', 'ultra'], weight: 1 }]);
  store.kv.set('settings', { provider: 'yandex', key: 'AQVN-test', folder: 'b1gfolder', browser: false });
  const port = await freePort(), base = 'http://127.0.0.1:' + port, adminPw = crypto.randomBytes(24).toString('base64url');
  let logs = '';
  child = spawn(process.execPath, ['server.js'], { cwd: dir, env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), PUBLIC_URL: base, CODE_RUNNER: 'off', PROBE_MODELS: 'off', ADMIN_PASSWORD: adminPw, YANDEX_SEARCH_URL: fakeUrl + '/yandex' }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (d) => (logs += d)); child.stderr.on('data', (d) => (logs += d));
  for (let i = 0; i < 150; i++) { try { if ((await fetch(base + '/healthz')).ok) break; } catch {} await delay(100); if (child.exitCode != null) throw new Error('сервер не запустился:\n' + logs); }

  const r = await fetch(base + '/api/chat', { method: 'POST', headers: { Cookie: 'premier_session=' + token, 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ model: 'm1', web: true, messages: [{ role: 'user', content: 'какой сейчас курс доллара?' }] }) });
  assert.equal(r.status, 200, logs);
  const lines = (await r.text()).split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
  assert.deepEqual(lines.filter((x) => x.e), [], 'без ошибок');
  assert.equal(lines.filter((x) => typeof x.t === 'string').map((x) => x.t).join(''), 'Курс вырос [1]. Рубль укрепился [3].');

  assert.equal(st.search.length, 1); assert.equal(st.search[0].auth, 'Api-Key AQVN-test'); assert.equal(st.search[0].body.query.queryText, 'курс доллара'); assert.equal(st.search[0].body.folderId, 'b1gfolder');
  assert.match(st.model[0].messages[0].content, /ставь его номер: \[1\]/, 'модели объяснено, как ставить сноски');
  const tool = st.model[1].messages.find((m) => m.role === 'tool');
  assert.match(tool.content, /^\[1\] Курс доллара ЦБ РФ\nhttps:\/\/cbr\.ru\/currency_base\/daily\/\?a=1&b=2\n/); assert.match(tool.content, /\n\n\[3\] РИА Новости\n/);

  const src = lines.filter((x) => x.src), iText = lines.findIndex((x) => typeof x.t === 'string');
  assert.equal(src.length, 2, 'источники приходят дважды: после поиска и в конце');
  assert.ok(lines.indexOf(src[0]) < iText, 'первый раз — до текста ответа, чтобы сноски были ссылками сразу');
  assert.deepEqual(src[0].src, [{ n: 1, title: 'Курс доллара ЦБ РФ', url: 'https://cbr.ru/currency_base/daily/?a=1&b=2' }, { n: 2, title: 'РБК Quote', url: 'https://www.rbc.ru/quote' }, { n: 3, title: 'РИА Новости', url: 'https://ria.ru/economy/' }]);
  assert.deepEqual(src[1].src.map((x) => x.n), [1, 3], 'под ответом — только процитированные');
  assert.equal(src[1].src[0].snippet, 'Официальный курс доллара на сегодня … Динамика за неделю');

  // панель управления: Яндекс выбирается как поисковик, ключ обязателен, каталог сохраняется, «Проверить» ищет
  const login = await (await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ password: adminPw }) })).json();
  const admin = async (p, body) => { const x = await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + login.token, 'Content-Type': 'application/json', Origin: base }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: x.status, json: await x.json() }; };
  const cur = await admin('/api/admin/search');
  assert.equal(cur.status, 200, JSON.stringify(cur.json)); assert.equal(cur.json.provider, 'yandex'); assert.equal(cur.json.folder, 'b1gfolder'); assert.ok(cur.json.providers.yandex); assert.ok(cur.json.keyed.includes('yandex'));
  assert.doesNotMatch(JSON.stringify(cur.json), /AQVN-test/, 'ключ целиком наружу не отдаётся');
  assert.equal((await admin('/api/admin/search', { provider: 'yandex', key: '', folder: 'плохой каталог' })).status, 400);
  assert.equal((await admin('/api/admin/search', { provider: 'yandex', key: '', folder: 'b1gnew' })).status, 200);
  const probe = await admin('/api/admin/search/test', {});
  assert.equal(probe.json.ok, true, JSON.stringify(probe.json)); assert.equal(probe.json.results.length, 3);
  assert.equal(st.search.at(-1).body.folderId, 'b1gnew');
});
