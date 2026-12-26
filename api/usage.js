'use strict';
// Журнал запросов к API (без текстов запросов и ответов) и статистика для кабинета.
const KEEP_DAYS = 31;
const DAY = 86400000, HOUR = 3600000;
const MSK = 3 * 3600e3; // сутки лимитов считаются по Москве — так же, как в тарифах
const dayOf = (ms) => new Date(ms + MSK).toISOString().slice(0, 10);
const dayStart = (ms = Date.now()) => { const d = new Date(ms + MSK); d.setUTCHours(0, 0, 0, 0); return d.getTime() - MSK; };

// monitor — для тревоги, когда запись журнала потеряна (API-11): журнал — «лучшее усилие», а лимиты ключа от него зависеть не должны.
function createUsage(store, monitor) {
  store.db.exec(`CREATE TABLE IF NOT EXISTS api_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, key_id TEXT, at INTEGER NOT NULL,
    model TEXT, proto TEXT, client TEXT, stream INTEGER, status INTEGER, ms INTEGER, ttft INTEGER,
    in_tok INTEGER, out_tok INTEGER, cost REAL, err TEXT);
    CREATE INDEX IF NOT EXISTS api_log_uid_at ON api_log(uid, at);`);
  store.db.exec('CREATE INDEX IF NOT EXISTS api_log_at ON api_log(at)'); // prune() по одному at без uid
  const q = (sql) => store.db.prepare(sql);
  // в базах прежних версий у api_log и api_key_spend есть ещё столбец с расходом удалённой системы: он не читается и не пишется
  store.db.exec('CREATE INDEX IF NOT EXISTS api_log_key_at ON api_log(key_id, at)');
  // Дневной счётчик расхода ключа (API-11): лимиты ключа считаются по нему, а не по строкам api_log (их вставка может не удаться, строки могут удалить).
  // Меняется в той же транзакции, что и списание (spend), и уточняется по итогам запроса (возврат).
  store.db.exec('CREATE TABLE IF NOT EXISTS api_key_spend (key_id TEXT NOT NULL, day TEXT NOT NULL, requests INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (key_id, day))');
  const prune = () => { try { q('DELETE FROM api_log WHERE at < ?').run(Date.now() - KEEP_DAYS * 86400000); q('DELETE FROM api_key_spend WHERE day < ?').run(dayOf(Date.now() - KEEP_DAYS * 86400000)); } catch {} };
  prune(); setInterval(prune, 6 * 3600e3).unref();

  let lost = 0;
  return {
    dayStart,
    get lost() { return lost; },
    // изменить счётчик запросов ключа за сутки момента at: dRequests может быть отрицательным (возврат); ошибки НЕ глотаем — вызывающий решает
    spend(keyId, dRequests, at = Date.now()) {
      const n = Math.trunc(Number(dRequests) || 0);
      if (!keyId || !n) return;
      // первая запись за сутки: счётчик стартует с того, что уже есть в журнале (день обновления / потерянный счётчик), и дальше он — единственный источник
      const d0 = dayStart(at);
      q('INSERT OR IGNORE INTO api_key_spend (key_id, day, requests) SELECT ?, ?, count(*) FROM api_log WHERE key_id = ? AND at >= ? AND at < ? AND cost > 0').run(keyId, dayOf(at), keyId, d0, d0 + 86400000);
      q('INSERT INTO api_key_spend (key_id, day, requests) VALUES (?, ?, max(0, ?)) ON CONFLICT(key_id, day) DO UPDATE SET requests = max(0, requests + ?)').run(keyId, dayOf(at), n, n);
    },
    log(r) {
      try {
        q('INSERT INTO api_log (uid, key_id, at, model, proto, client, stream, status, ms, ttft, in_tok, out_tok, cost, err) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(r.uid, r.key_id || null, r.at || Date.now(), r.model || null, r.proto || null, r.client ? String(r.client).slice(0, 60) : null, r.stream ? 1 : 0, r.status | 0, r.ms | 0, r.ttft == null ? null : r.ttft | 0, r.in_tok | 0, r.out_tok | 0, Number(r.cost) || 0, r.err ? String(r.err).slice(0, 300) : null);
      } catch (e) { lost++; console.log('api log:', e.message); if (monitor && monitor.error) { try { monitor.error('API журнал запросов: запись потеряна', e); } catch {} } }
    },
    todayByKey(uid) {
      const m = new Map();
      for (const r of q('SELECT key_id, count(*) AS n FROM api_log WHERE uid = ? AND at >= ? GROUP BY key_id').all(uid, dayStart())) m.set(r.key_id, r.n);
      return m;
    },
    // сколько запросов ключ потратил за сутки по Москве момента at (для лимита ключа); отказы и возвращённые запросы не считаются.
    // Источник один — счётчик; пока его строки за сутки нет (день обновления), значение берётся из журнала за те же сутки, без записи (spend создаст строку из него же)
    keyToday(keyId, at = Date.now()) {
      const c = q('SELECT requests FROM api_key_spend WHERE key_id = ? AND day = ?').get(keyId, dayOf(at));
      if (c) return { requests: c.requests };
      const d0 = dayStart(at);
      return { requests: q('SELECT count(*) AS n FROM api_log WHERE key_id = ? AND at >= ? AND at < ? AND cost > 0').get(keyId, d0, d0 + 86400000).n };
    },
    // cost в stats и list — во внутренних единицах (вес модели): наружу кабинет отдаёт только проценты дневного лимита (api/index.js)
    stats(uid, days, offset = 0) {
      days = Math.min(KEEP_DAYS, Math.max(1, days | 0 || 30));
      const now = Date.now(), today = dayStart(now);
      // Не захватываем обрезанные сутки на границе хранения журнала.
      const back = days === 1 ? Math.min(KEEP_DAYS - 1, Math.max(0, Math.trunc(offset) || 0)) : 0;
      const from = today - (days - 1 + back) * DAY, to = Math.min(now + 1, from + days * DAY);
      const step = days === 1 ? HOUR : DAY;
      const rows = q(`SELECT CAST((at - ?) / ? AS INTEGER) AS bucket, count(*) AS requests, sum(cost) AS cost, sum(status >= 400) AS errors, sum(in_tok) AS in_tok, sum(out_tok) AS out_tok
        FROM api_log WHERE uid = ? AND at >= ? AND at < ? GROUP BY bucket`).all(from, step, uid, from, to);
      const empty = () => ({ requests: 0, cost: 0, errors: 0, in_tok: 0, out_tok: 0 });
      const out = Array.from({ length: days }, (_, i) => ({ day: dayOf(from + i * DAY), ...empty() }));
      const hours = days === 1 ? Array.from({ length: Math.ceil((to - from) / HOUR) }, (_, hour) => ({ hour, ...empty() })) : null;
      for (const { bucket, ...values } of rows) {
        const d = out[hours ? 0 : bucket];
        for (const k of Object.keys(values)) d[k] += values[k] || 0;
        if (hours) Object.assign(hours[bucket], values, { cost: Math.round(values.cost * 10) / 10 });
      }
      for (const d of out) d.cost = Math.round(d.cost * 10) / 10;
      const by_model = q('SELECT model, count(*) AS requests, sum(cost) AS cost FROM api_log WHERE uid = ? AND at >= ? AND at < ? GROUP BY model ORDER BY requests DESC LIMIT 20').all(uid, from, to)
        .map((r) => ({ model: r.model, requests: r.requests, cost: Math.round(r.cost * 10) / 10 }));
      const by_client = q('SELECT coalesce(client, ?) AS client, count(*) AS requests FROM api_log WHERE uid = ? AND at >= ? AND at < ? GROUP BY 1 ORDER BY requests DESC LIMIT 12').all('—', uid, from, to);
      return { days: out, hours, by_model, by_client, from, to };
    },
    list(uid, { limit = 50, before = null, key = null } = {}) {
      limit = Math.min(200, Math.max(1, limit | 0 || 50));
      const args = [uid]; let where = 'uid = ?';
      if (before) { where += ' AND id < ?'; args.push(Number(before) | 0); }
      if (key) { where += ' AND key_id = ?'; args.push(String(key)); }
      const items = q(`SELECT * FROM api_log WHERE ${where} ORDER BY id DESC LIMIT ?`).all(...args, limit + 1);
      const more = items.length > limit; if (more) items.pop();
      return { items: items.map((r) => ({ id: r.id, at: r.at, key_id: r.key_id, client: r.client, model: r.model, proto: r.proto, stream: !!r.stream, status: r.status, ms: r.ms, ttft: r.ttft, in_tok: r.in_tok, out_tok: r.out_tok, cost: Math.round(r.cost * 10) / 10, err: r.err })), next: more ? items[items.length - 1].id : null };
    },
  };
}

module.exports = { createUsage, dayStart };
