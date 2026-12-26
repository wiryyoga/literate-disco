'use strict';
// Один процесс Premier обслуживает SQLite и long polling отдельного бота.
const { randomBytes, createHash } = require('node:crypto');
const delay = require('node:timers/promises').setTimeout;
const hash = (s) => createHash('sha256').update(s).digest('hex');
const random = () => randomBytes(24).toString('base64url');
const fail = (status, msg) => {
  throw Object.assign(new Error(msg), { status });
};
const admin = (m) => ['creator', 'administrator'].includes(m?.status);
const member = (m) => admin(m) || m?.status === 'member' || (m?.status === 'restricted' && m.is_member === true);
const SCHEMA = `CREATE TABLE IF NOT EXISTS tg_api_links(
 uid TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 tg TEXT UNIQUE NOT NULL, bound INTEGER NOT NULL, generation INTEGER NOT NULL DEFAULT 0,
 state TEXT NOT NULL DEFAULT 'unknown', checked INTEGER NOT NULL DEFAULT 0, missing TEXT NOT NULL DEFAULT '[]');
CREATE TABLE IF NOT EXISTS tg_api_pending(
 uid TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 digest TEXT UNIQUE NOT NULL, expires INTEGER NOT NULL, tg TEXT, issued INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS tg_api_exp ON tg_api_pending(expires);
CREATE TABLE IF NOT EXISTS tg_api_hold(tg TEXT PRIMARY KEY, until_ms INTEGER NOT NULL);
CREATE TRIGGER IF NOT EXISTS tg_api_delete BEFORE DELETE ON users BEGIN
 INSERT OR REPLACE INTO tg_api_hold SELECT tg,(unixepoch()+2592000)*1000 FROM tg_api_links WHERE uid=OLD.id;
END;`;
function createTelegram({ store, token = '', site = '', clock = Date.now, transport }) {
  const { db, tx, kv } = store;
  db.exec(SCHEMA);
  const q = (s) => db.prepare(s),
    byUser = q('SELECT * FROM tg_api_links WHERE uid=?'),
    byTg = q('SELECT * FROM tg_api_links WHERE tg=?');
  const find = (uid) => byUser.get(String(uid));
  const cfgKey = 'telegram:api:config';
  let cfg = kv.get(cfgKey, { channels: [], seconds: 60, rev: 0 }),
    bot,
    polling = false,
    stopped = false,
    retry = 0,
    busy = 0,
    adminOK = false,
    rightsEpoch = 0,
    cleaner;
  const pendingChecks = new Map(),
    limits = new Map();
  const configured = () => !!(bot && cfg.channels.length && adminOK);
  function limit(k, ms) {
    const now = clock();
    if ((limits.get(k) || 0) > now) return false;
    if (limits.size > 12000) limits.delete(limits.keys().next().value);
    limits.set(k, now + ms);
    return true;
  }
  function cleanup() {
    const t = clock();
    q('DELETE FROM tg_api_pending WHERE expires<=?').run(t);
    q('DELETE FROM tg_api_hold WHERE until_ms<=?').run(t);
    for (const [k, v] of limits) if (v <= t) limits.delete(k);
  }
  async function call(method, b = {}) {
    if (retry > clock()) throw Error('Telegram busy');
    try {
      if (transport) return await transport(method, b);
      const r = await fetch('https://api.telegram.org/bot' + token + '/' + method, {
        method: 'POST',
        redirect: 'error',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(b),
        signal: AbortSignal.timeout(method === 'getUpdates' ? 33000 : 5500),
      });
      const v = await r.json();
      if (v.parameters?.retry_after) retry = clock() + 1000 * Math.min(3600, +v.parameters.retry_after);
      if (!r.ok || !v.ok) throw Error();
      return v.result;
    } catch {
      throw Error('Telegram unavailable');
    } // Не передавать URL и ошибки транспорта в журнал.
  }
  async function identify() {
    const me = await call('getMe');
    if (!me.is_bot || !Number.isSafeInteger(me.id) || !/^[a-z\d_]{3,32}$/i.test(me.username))
      throw Error('Bot unavailable');
    bot = me;
    return me;
  }
  async function rights(channels) {
    try {
      return (
        await Promise.all(channels.map((c) => call('getChatMember', { chat_id: c.id, user_id: bot.id })))
      ).every(admin);
    } catch {
      return false;
    }
  }
  function invalidateAll() {
    db.exec("UPDATE tg_api_links SET state='unknown',checked=0,generation=generation+1,missing='[]'");
  }
  async function init() {
    cleanup();
    invalidateAll();
    await identify();
    const snap = cfg;
    const ok = await rights(snap.channels);
    if (snap === cfg) adminOK = ok;
  }
  function overview() {
    return {
      bot: bot?.username || null,
      configured: configured(),
      token: !!token,
      polling,
      adminOK,
      site: /^https:\/\//.test(site),
      ...cfg,
      stats: q(
        "SELECT count(*) linked, count(*) FILTER (WHERE state='yes') confirmed, count(*) FILTER (WHERE state='no') missing FROM tg_api_links",
      ).get(),
      conflicts: kv.get('telegram:api:conflicts', 0),
    };
  }
  async function save(b) {
    if (!bot) fail(503, 'Нет связи с ботом. Проверьте токен и сеть.');
    const snap = cfg;
    if (b?.rev !== snap.rev) fail(409, 'Обновите настройки перед сохранением.');
    if (!Number.isInteger(b.seconds) || b.seconds < 15 || b.seconds > 300)
      fail(400, 'Интервал: от 15 до 300 секунд.');
    if (!Array.isArray(b.channels) || !b.channels.length || b.channels.length > 8)
      fail(400, 'Укажите от 1 до 8 каналов.');
    const channels = await Promise.all(
      b.channels.map(async (x) => {
        const ref = String(x?.id || '').trim();
        if (!/^(@[a-z][a-z\d_]{3,31}|-100\d{6,14})$/i.test(ref)) fail(400, 'Нужен @username или ID канала -100…');
        const chat = await call('getChat', { chat_id: ref[0] === '@' ? ref : Number(ref) }).catch(() => null);
        if (chat?.type !== 'channel' || !Number.isSafeInteger(chat.id) || chat.id >= 0)
          fail(400, 'Канал недоступен: ' + ref);
        const url = chat.username ? 'https://t.me/' + chat.username : String(x.url || '').trim();
        if (
          !/^https:\/\/t\.me\/(?:[a-z\d_]{3,32}|(?:\+|joinchat\/)[a-z\d_-]{6,100})$/i.test(url) ||
          (!chat.username && !/^https:\/\/t\.me\/(\+|joinchat\/)/.test(url))
        )
          fail(400, 'Для закрытого канала укажите ссылку-приглашение https://t.me/+…');
        return { id: chat.id, title: String(chat.title || ref).slice(0, 80), url };
      }),
    );
    if (new Set(channels.map((x) => x.id)).size !== channels.length) fail(400, 'Канал указан дважды.');
    const epoch = rightsEpoch;
    if (!(await rights(channels)) || epoch !== rightsEpoch)
      fail(400, 'Назначьте бота администратором всех каналов и повторите проверку.');
    if (snap !== cfg) fail(409, 'Настройки уже изменены. Обновите страницу.');
    const next = { channels, seconds: b.seconds, rev: cfg.rev + 1 };
    tx(() => {
      kv.set(cfgKey, next);
      invalidateAll();
    });
    cfg = next;
    adminOK = true;
    return overview();
  }
  function reset(login) {
    const u = store.users.byLogin(String(login || '').trim());
    if (!u || !find(u.id)) fail(404, 'Привязка не найдена');
    tx(() => {
      q('DELETE FROM tg_api_pending WHERE uid=?').run(u.id);
      q('DELETE FROM tg_api_links WHERE uid=?').run(u.id);
      q('DELETE FROM api_tokens WHERE uid=?').run(u.id);
    });
    return overview();
  }
  const fresh = (r) =>
    r &&
    r.checked > 0 &&
    clock() >= r.checked &&
    clock() - r.checked < (r.state === 'error' ? 6000 : cfg.seconds * 1000);
  function describe(uid, brief = false) {
    const r = find(uid),
      ready = configured(),
      valid = ready && fresh(r);
    const state = !ready ? 'setup' : !r ? 'link' : !valid ? 'unknown' : r.state;
    return {
      state,
      ok: state === 'yes',
      linked: !!r,
      bot: bot?.username || null,
      channels:
        !brief && r && ready
          ? cfg.channels.map((c) => ({
              title: c.title,
              url: c.url,
              missing: valid && JSON.parse(r.missing).includes(c.id),
            }))
          : [],
    };
  }
  async function check(uid, force = false) {
    const row = find(uid);
    if (!row || !configured()) return describe(uid);
    const old = pendingChecks.get(uid);
    if (old && old.gen === row.generation && old.tg === row.tg) return old.promise;
    if (fresh(row) && (!force || !limit('verify:' + uid, 3000))) return describe(uid);
    if (!fresh(row)) limit('verify:' + uid, 1700);
    if (busy >= 16) return { ...describe(uid), state: 'error', ok: false };
    const snap = cfg,
      started = clock();
    busy++;
    const promise = (async () => {
      try {
        const missing = [];
        let state = 'yes';
        try {
          const all = await Promise.all(
            snap.channels.map((c) => call('getChatMember', { chat_id: c.id, user_id: Number(row.tg) })),
          );
          all.forEach((m, i) => {
            if (!m?.status || String(m.user?.id) !== row.tg) throw Error();
            if (!member(m)) missing.push(snap.channels[i].id);
          });
          if (missing.length) state = 'no';
        } catch {
          state = 'error';
          missing.length = 0;
        }
        if (cfg === snap && configured())
          q(
            'UPDATE tg_api_links SET state=?,checked=?,missing=? WHERE uid=? AND tg=? AND generation=? AND bound=?',
          ).run(state, started, JSON.stringify(missing), uid, row.tg, row.generation, row.bound);
        return describe(uid);
      } finally {
        busy--;
        if (pendingChecks.get(uid)?.promise === promise) pendingChecks.delete(uid);
      }
    })();
    pendingChecks.set(uid, { promise, gen: row.generation, tg: row.tg });
    return promise;
  }
  function access(uid) {
    const s = describe(uid, true);
    return s.state === 'unknown' ? check(uid) : s;
  }
  async function allowed(uid) {
    return (await access(uid)).ok;
  }
  function issue(uid) {
    if (!configured()) fail(503, 'Telegram не настроен');
    if (find(uid)) fail(409, 'Telegram уже привязан');
    const now = clock(),
      key = random();
    tx(() => {
      const prev = q('SELECT issued FROM tg_api_pending WHERE uid=?').get(uid);
      if (prev && prev.issued + 4000 > now) fail(429, 'Подождите несколько секунд');
      q('INSERT OR REPLACE INTO tg_api_pending(uid,digest,expires,issued) VALUES(?,?,?,?)').run(
        uid,
        hash(key),
        now + 600000,
        now,
      );
    });
    return { url: `https://t.me/${bot.username}?start=${key}` };
  }
  function claim(key, tg, confirm) {
    return tx(() => {
      const p = q('SELECT * FROM tg_api_pending WHERE digest=? AND expires>?').get(hash(key), clock());
      if (!p || find(p.uid) || !configured() || (confirm ? p.tg !== tg : p.tg !== null)) return null;
      const u = store.users.get(p.uid);
      if (!u || u.banned) return null;
      if (byTg.get(tg) || q('SELECT 1 FROM tg_api_hold WHERE tg=? AND until_ms>?').get(tg, clock())) {
        kv.set('telegram:api:conflicts', kv.get('telegram:api:conflicts', 0) + 1);
        q('DELETE FROM tg_api_pending WHERE uid=?').run(p.uid);
        return { conflict: true };
      }
      if (!confirm) {
        const k = random();
        q('UPDATE tg_api_pending SET tg=?,digest=? WHERE uid=?').run(tg, hash(k), p.uid);
        return { key: k, login: u.login };
      }
      q('DELETE FROM tg_api_pending WHERE uid=?').run(p.uid);
      q('INSERT INTO tg_api_links(uid,tg,bound) VALUES(?,?,?)').run(p.uid, tg, clock());
      return { uid: p.uid };
    });
  }
  function change(ev, self) {
    const channel = ev.chat?.id,
      m = ev.new_chat_member;
    if (!cfg.channels.some((c) => c.id === channel) || !m?.user) return;
    if (self) {
      rightsEpoch++;
      if (!admin(m)) {
        adminOK = false;
        invalidateAll();
      }
      return;
    }
    const tg = String(m.user.id),
      r = byTg.get(tg);
    if (!r) return;
    const joined = member(m);
    q('UPDATE tg_api_links SET generation=generation+1,state=?,checked=?,missing=? WHERE tg=?').run(
      joined ? 'unknown' : 'no',
      joined ? 0 : clock(),
      JSON.stringify(joined ? [] : [channel]),
      tg,
    );
    if (joined) void check(r.uid, true).catch(() => {});
  }
  async function update(u) {
    if (u.chat_member || u.my_chat_member) {
      change(u.chat_member || u.my_chat_member, !!u.my_chat_member);
      return;
    }
    const cb = u.callback_query,
      msg = cb?.message || u.message,
      from = cb?.from || msg?.from;
    if (
      !from ||
      from.is_bot ||
      !Number.isSafeInteger(from.id) ||
      msg?.chat?.type !== 'private' ||
      msg.chat.id !== from.id
    )
      return;
    const tg = String(from.id),
      en = !!from.language_code && !/^(ru|uk|be)/.test(from.language_code),
      t = (ru, eng) => (en ? eng : ru);
    if (cb) void call('answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {});
    if (!limit('bot:' + tg + ':' + (cb?.data === 'check' ? 'check' : cb ? 'confirm' : 'start'), 800)) return;
    const send = (text, rows = []) =>
      call('sendMessage', {
        chat_id: from.id,
        text,
        ...(rows.length ? { reply_markup: { inline_keyboard: rows } } : {}),
      });
    const start = !cb && /^\/start(?:@\w+)?(?: ([\w-]{32}))?$/.exec(msg.text || ''),
      bind = cb && /^bind:([\w-]{32})$/.exec(cb.data || '');
    if (!start && !bind && cb?.data !== 'check') return;
    const back = /^https:\/\//.test(site)
      ? [[{ text: t('Открыть Premier API', 'Open Premier API'), url: site + '/developers' }]]
      : [];
    if (!configured())
      return send(
        t('Проверка временно недоступна. Попробуйте позже.', 'Verification unavailable. Try again later.'),
      );
    if (start?.[1] || bind) {
      const result = claim(start?.[1] || bind[1], tg, !!bind);
      if (!result)
        return send(
          t(
            'Ссылка истекла или уже использована. Получите новую в Premier.',
            'Expired or used link. Request another one in Premier.',
          ),
          back,
        );
      if (result.conflict)
        return send(
          t(
            'Этот Telegram уже привязан или действует пауза после удаления аккаунта.',
            'This Telegram is linked or in a deletion cooldown.',
          ),
          back,
        );
      if (result.key)
        return send(
          t('Привязать Telegram к аккаунту Premier «', 'Link Telegram to Premier account “') +
            result.login +
            t(
              '»? Подтверждайте только свой аккаунт. Другой аккаунт привязать не получится.',
              '”? Only confirm your own account. You cannot link another one.',
            ),
          [[{ text: t('Подтвердить привязку', 'Confirm link'), callback_data: 'bind:' + result.key }]],
        );
    }
    const r = byTg.get(tg);
    if (!r)
      return send(
        t(
          'Начните с кнопки Telegram в разделе API на сайте Premier.',
          'Start from the Telegram button in Premier API.',
        ),
        back,
      );
    const s = await check(r.uid, true);
    if (s.ok)
      return send(
        t(
          '✅ Доступ к API открыт. При отписке ключи приостановятся.',
          '✅ API access enabled. Leaving a channel pauses your keys.',
        ),
        back,
      );
    const rows = s.channels.map((c) => [{ text: (c.missing ? '○ ' : '') + c.title, url: c.url }]);
    rows.push([{ text: t('Проверить подписку', 'Check membership'), callback_data: 'check' }]);
    return send(
      s.state === 'no'
        ? t(
            'Подпишитесь на все каналы и нажмите «Проверить подписку».',
            'Join every channel, then tap Check membership.',
          )
        : t(
            'Не удалось проверить подписку. Повторите через несколько секунд.',
            'Could not verify. Retry in a few seconds.',
          ),
      rows,
    );
  }
  async function loop() {
    let offset = 0,
      nextRights = 0;
    while (!stopped) {
      try {
        if (!bot) {
          await identify();
          nextRights = 0;
        }
        if (clock() >= nextRights) {
          const snap = cfg;
          const ok = await rights(snap.channels);
          if (snap === cfg) {
            if (!ok && adminOK) invalidateAll();
            adminOK = ok;
          }
          nextRights = clock() + 60000;
        }
        const list = await call('getUpdates', {
          offset,
          timeout: 22,
          allowed_updates: ['message', 'callback_query', 'chat_member', 'my_chat_member'],
        });
        polling = true;
        for (const u of list) {
          if (stopped) return;
          offset = u.update_id + 1;
          if (u.my_chat_member) nextRights = 0;
          void update(u).catch(() => {});
        }
      } catch {
        polling = false;
        await delay(Math.max(4000, retry - clock()), null, { ref: false });
      }
    }
  }
  function start() {
    if (cleaner || stopped) return;
    cleanup();
    invalidateAll();
    // Expire pending challenges and deletion holds even during a Telegram outage.
    cleaner = setInterval(cleanup, 60000);
    cleaner.unref();
    if (token) void loop();
  }
  return {
    start,
    stop() {
      stopped = true;
      clearInterval(cleaner);
    },
    init,
    overview,
    save,
    reset,
    issue,
    check,
    access,
    allowed,
    describe,
    update,
  };
}
module.exports = { createTelegram, SCHEMA };
