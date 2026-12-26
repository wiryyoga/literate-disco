'use strict';
// IDE (/ide): страница, файлы и адрес превью. Терминал — /api/cloud/tty, модели — /api/models и /api/chat, те же, что в чате.
// Файлы читает, пишет и ищет отдельный процесс ide/bin/premier-ide (исходники — ide/helper, сборка — ide/build-helper.sh):
// поиск по большому проекту не задерживает чат. Процесс слушает unix-сокет и верит заголовкам X-Ide-*, поэтому вход,
// тариф и квота проверяются здесь, до каждого запроса.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');

const BIN = process.env.IDE_HELPER || path.join(__dirname, 'ide', 'bin', 'premier-ide');
const PAGE = path.join(__dirname, 'ide', 'page.html');
// путь запроса → метод; write — меняет файлы, нужен действующий тариф
const ROUTES = {
  '/api/ide/tree': { GET: {} }, '/api/ide/file': { GET: {}, PUT: { write: true } }, '/api/ide/paths': { GET: {} }, '/api/ide/search': { GET: {} },
  '/api/ide/changes': { POST: { poll: true } }, '/api/ide/mkdir': { POST: { write: true } }, '/api/ide/move': { POST: { write: true } },
};
const POLLS_MAX = 12; // ожиданий изменений на пользователя: по одному на вкладку IDE

function createIde({ threads, readBody, cloud, cloudPreview, json, currentUser, quotaMB, planOf, accountGuard, languageHeaders, publicUser, monitor }) {
  /* ---------- процесс, работающий с файлами ---------- */
  let helper = null, failedAt = 0;
  const agent = new http.Agent({ keepAlive: true, maxFreeSockets: 16 });
  function start(root) {
    if (helper) return helper.ready;
    if (Date.now() - failedAt < 2000) return Promise.reject(new Error('процесс файлов IDE перезапускается'));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'premier-ide-')), socket = path.join(dir, 's'); // папка 0700: сокет виден только серверу
    const p = spawn(BIN, ['-socket', socket, '-root', root], { stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: process.env.PATH } });
    const me = helper = { p, dir };
    let err = '';
    p.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    p.stdin.on('error', () => {});
    me.ready = new Promise((ok, no) => {
      p.stdout.once('data', () => ok(socket));
      const gone = (e) => {
        if (helper === me) helper = null;
        failedAt = Date.now(); fs.rmSync(dir, { recursive: true, force: true });
        const why = new Error('процесс файлов IDE остановился: ' + (e?.message || err.trim() || 'код ' + p.exitCode));
        if (!me.stopping) monitor.error('ide.helper', why);
        no(why);
      };
      p.once('error', gone); p.once('exit', () => gone());
    });
    me.ready.catch(() => {});
    return me.ready;
  }
  const built = () => { try { fs.accessSync(BIN, fs.constants.X_OK); return true; } catch { return false; } };

  /* ---------- запросы к файлам ---------- */
  const polls = new Map();
  async function proxy(req, res, url, u, quota, route) {
    if (!built()) return json(res, 503, { code: 'helper' });
    let room = null;
    if (route.write) {
      // свой заголовок чужая страница послать не может, а вкладка другого аккаунта получит отказ и не запишет файл не туда
      if (req.headers['x-premier-owner'] !== encodeURIComponent(u.id)) return json(res, 403, { code: 'owner' });
      room = await cloud.ideRoom(u.id, quota);
    }
    const home = cloud.ideHome(u.id, quota > 0);
    if (!home) return json(res, 404, { code: 'missing' });
    const socketPath = await start(home.root);
    const headers = { 'X-Ide-Home': home.name, ...(room == null ? {} : { 'X-Ide-Room': room }), ...(home.own ? { 'X-Ide-Owner': `${home.own.uid}:${home.own.gid}` } : {}) };
    for (const h of ['content-length', 'content-type', 'transfer-encoding']) if (req.headers[h]) headers[h] = req.headers[h];
    if (route.poll) {
      const n = polls.get(u.id) || 0; if (n >= POLLS_MAX) return json(res, 429, { code: 'busy' });
      polls.set(u.id, n + 1);
      res.once('close', () => { const k = polls.get(u.id) - 1; if (k > 0) polls.set(u.id, k); else polls.delete(u.id); });
    }
    await new Promise((done) => {
      const up = http.request({ agent, socketPath, method: req.method, path: url.pathname.slice('/api/ide'.length) + url.search, headers }, (r) => {
        const out = { 'Cache-Control': 'no-store', 'Content-Type': r.headers['content-type'] || 'application/octet-stream' };
        for (const h of ['content-length', 'x-ide-rev']) if (r.headers[h]) out[h] = r.headers[h];
        if (!req.complete) out.Connection = 'close'; // отказ до конца тела: его остаток не должен стать следующим запросом
        res.writeHead(r.statusCode, out);
        if (route.write && r.statusCode === 200) { let s = ''; r.on('data', (d) => { s += d; }); r.on('end', () => { try { cloud.ideWrote(u.id, Number(JSON.parse(s).grow) || 0); } catch {} }); }
        r.pipe(res); r.on('error', () => res.destroy());
      });
      up.on('error', () => { if (!res.headersSent && !res.destroyed) json(res, 502, { code: 'helper' }); else res.destroy(); });
      res.once('close', () => { up.destroy(); done(); });
      req.pipe(up);
    });
  }

  /* ---------- разговоры и правки (chat-thread.js) ---------- */
  async function talk(req, res, url, p, m, u) {
    const q = (k) => String(url.searchParams.get(k) || '');
    res.setHeader('Cache-Control', 'private, no-store');
    if (p === '/api/ide/chats' && m === 'GET') return json(res, 200, q('q').trim() ? { ids: threads.find(u.id, q('q').trim().slice(0, 200)) } : { chats: threads.chats(u.id) });
    if (p === '/api/ide/chat' && m === 'GET') { const c = threads.chat(u.id, q('id')); return json(res, c ? 200 : 404, c || { code: 'missing' }); }
    if (p === '/api/ide/chat' && (m === 'PUT' || m === 'DELETE')) {
      if (req.headers['x-premier-owner'] !== encodeURIComponent(u.id)) return json(res, 403, { code: 'owner' });
      if (m === 'DELETE') { threads.drop(u.id, q('id')); return json(res, 200, { ok: true }); }
      const b = await readBody(req, 9e6), d = b?.data;
      if (!d || typeof d !== 'object' || typeof d.id !== 'string' || !/^[\w-]{1,64}$/.test(d.id) || !Array.isArray(d.msgs)) return json(res, 400, { code: 'body' });
      const w = threads.put(u.id, Math.max(0, Number(b.base) || 0), d);
      return w ? json(res, 200, w) : json(res, 409, { code: 'conflict', ...threads.chat(u.id, d.id) });
    }
    if (p === '/api/ide/edits' && m === 'GET') return json(res, 200, { edits: threads.list(u.id, q('cid')) });
    if (p === '/api/ide/edit' && m === 'GET') { const c = threads.change(u.id, Number(q('id')) || 0); return json(res, c ? 200 : 404, c || { code: 'missing' }); }
    if (p === '/api/ide/undo' && m === 'POST') {
      if (req.headers['x-premier-owner'] !== encodeURIComponent(u.id)) return json(res, 403, { code: 'owner' });
      const quota = quotaMB(u); if (!(quota > 0)) return json(res, 403, { code: 'plan' });
      if (undoing.has(u.id)) return json(res, 429, { code: 'busy' });
      undoing.add(u.id);
      try {
        const b = await readBody(req, 1e4), signal = AbortSignal.timeout(120000);
        return json(res, 200, await threads.undo(u.id, { cid: b.cid, mid: b.mid, id: Number(b.id) || 0 }, async (name, args) => /^Готово/.test((await cloud.exec(u.id, quota, name, args, signal)).text || '')));
      } catch (e) { return json(res, e.status || 502, { code: e.code === 'plan' || e.code === 'disk' ? e.code : 'helper' }); }
      finally { undoing.delete(u.id); }
    }
    return false;
  }
  const undoing = new Set(), TALK = /^\/api\/ide\/(?:chats|chat|edits|edit|undo)$/;

  async function handle(req, res, url, p, m) {
    const u = currentUser(req); if (!u) return json(res, 401, { error: 'Войдите в аккаунт' });
    if (TALK.test(p)) { if (await talk(req, res, url, p, m, u) === false) json(res, 404, { code: 'missing' }); return; }
    if (cloud.MODE === 'off') return json(res, 503, { code: 'off' });
    const quota = quotaMB(u);
    if (p === '/api/ide/status' && m === 'GET') {
      const st = await cloud.check();
      return json(res, 200, { plan: quota > 0, cloud: st.ok, helper: built(), preview: cloudPreview.on, planId: planOf(u)?.id || '' });
    }
    // Адрес для окна превью. Дальше страница перезагружает его сама: одноразовая ссылка нужна только для входа.
    if (p === '/api/ide/preview' && m === 'GET') {
      const port = Number(url.searchParams.get('port'));
      if (!cloudPreview.on) return json(res, 404, { code: 'preview' });
      if (!quota || !cloud.ready()) return json(res, 403, { code: 'plan' });
      if (!Number.isInteger(port) || port < 1024 || port > 65535) return json(res, 400, { code: 'port' });
      return json(res, 200, { url: cloudPreview.open(u.id, port) });
    }
    const route = ROUTES[p]?.[m]; if (!route) return json(res, 404, { code: 'missing' });
    try { await proxy(req, res, url, u, quota, route); }
    catch (e) { if (!res.headersSent) json(res, e.status || 502, { code: e.code === 'plan' || e.code === 'disk' ? e.code : 'helper' }); }
  }

  /* ---------- страница ---------- */
  let version = '';
  function page(req, res) {
    const u = currentUser(req);
    if (!u) { res.writeHead(302, { Location: '/login', 'Cache-Control': 'no-store' }); return res.end(); }
    const lang = languageHeaders(req, res);
    if (!version) {
      const h = crypto.createHash('sha256');
      for (const f of ['app.js', 'app.css']) h.update(fs.readFileSync(path.join(__dirname, 'public', 'ide', f)));
      version = h.digest('hex').slice(0, 12);
    }
    const me = JSON.stringify({ id: u.id, name: publicUser(u).name }).replace(/</g, '\\u003c');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' });
    res.end(fs.readFileSync(PAGE, 'utf8').replace('lang="ru"', `lang="${lang}"`).replaceAll('__V__', version).replace('<!--ME-->', () => `${accountGuard(u)}<script>window.ME=${me}</script>`));
  }

  // папку сокета убираем здесь: сайт завершится раньше, чем придёт событие exit
  function shutdown() { if (helper) { helper.stopping = true; helper.p.stdin.end(); fs.rmSync(helper.dir, { recursive: true, force: true }); } }
  return { page, handle, shutdown };
}

module.exports = { createIde, BIN };
