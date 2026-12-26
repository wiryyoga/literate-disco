'use strict';
// Статистика GPT-нагрузки Premier за 7 дней: api_log (токены) + modelstats (все вызовы, chat+api) + usage kv (чат, сообщения)
const db = require('/opt/premier/db.js');
const Q = db.db;
const now = Date.now();
const d7 = now - 7 * 86400000;
const GPT = "(model LIKE 'gpt%' OR model LIKE 'pro-gpt%')";

const T = Q.prepare(`SELECT COUNT(*) req, COALESCE(SUM(in_tok),0) itok, COALESCE(SUM(out_tok),0) otok, ROUND(AVG(in_tok)) ai, MAX(in_tok) xi, ROUND(AVG(out_tok)) ao, MAX(out_tok) xo, SUM(status>=400) errs FROM api_log WHERE at>=? AND ${GPT}`).get(d7);
console.log('API_7D', JSON.stringify(T));
const T1 = Q.prepare(`SELECT COUNT(*) req, COALESCE(SUM(in_tok),0) itok, COALESCE(SUM(out_tok),0) otok, ROUND(AVG(in_tok)) ai, MAX(in_tok) xi FROM api_log WHERE at>=? AND ${GPT}`).get(now - 86400000);
console.log('API_1D', JSON.stringify(T1));

console.log('API_PEAK_MIN', JSON.stringify(Q.prepare(`SELECT strftime('%m-%d %H:%M', at/1000,'utc') mm, COUNT(*) c FROM api_log WHERE at>=? AND ${GPT} GROUP BY mm ORDER BY c DESC LIMIT 5`).all(d7)));
console.log('API_BY_MODEL', JSON.stringify(Q.prepare(`SELECT model, COUNT(*) req, COALESCE(SUM(in_tok),0) itok, COALESCE(SUM(out_tok),0) otok, ROUND(AVG(in_tok)) ai, ROUND(AVG(out_tok)) ao, MAX(in_tok) xi FROM api_log WHERE at>=? AND ${GPT} GROUP BY model ORDER BY req DESC`).all(d7)));
console.log('API_BY_DAY', JSON.stringify(Q.prepare(`SELECT date((at+10800000)/1000,'unixepoch') d, COUNT(*) c, COALESCE(SUM(in_tok),0) itok FROM api_log WHERE at>=? AND ${GPT} GROUP BY d ORDER BY d`).all(d7)));

// modelstats: все вызовы (chat + api), 7 дней
console.log('MS_KINDS', JSON.stringify(Q.prepare(`SELECT kind, COUNT(*) c FROM modelstats WHERE at>=? AND ${GPT} GROUP BY kind`).all(d7)));
console.log('MS_PEAK_MIN', JSON.stringify(Q.prepare(`SELECT strftime('%m-%d %H:%M', at/1000,'utc') mm, kind, COUNT(*) c FROM modelstats WHERE at>=? AND ${GPT} GROUP BY mm, kind ORDER BY c DESC LIMIT 6`).all(d7)));
console.log('MS_BY_DAY', JSON.stringify(Q.prepare(`SELECT date((at+10800000)/1000,'unixepoch') d, kind, COUNT(*) c, ROUND(AVG(ms)) avg_ms FROM modelstats WHERE at>=? AND ${GPT} GROUP BY d, kind ORDER BY d`).all(d7)));
console.log('MS_OKRATE', JSON.stringify(Q.prepare(`SELECT model, COUNT(*) c, ROUND(100.0*SUM(ok)/COUNT(*),1) okpct FROM modelstats WHERE at>=? AND ${GPT} GROUP BY model ORDER BY c DESC`).all(d7)));

// usage kv: сообщения чата за 7 дней (все модели)
let totalM = 0, byDay = {};
for (let i = 6; i >= 0; i--) {
  const day = new Date(now - i * 86400000 + 10800000).toISOString().slice(0, 10); // MSK-день
  const row = Q.prepare("SELECT v FROM kv WHERE k=?").get('usage:' + day);
  let m = 0, users = 0;
  if (row) { try { const o = JSON.parse(row.v); for (const x of Object.values(o || {})) { if (x && typeof x === 'object') { m += x.m || 0; if (x.m) users++; } } } catch {} }
  byDay[day] = m; totalM += m;
}
console.log('CHAT_MSGS_7D', JSON.stringify({ totalM, byDay }));

// все модели в modelstats (чтобы видеть долю GPT)
console.log('ALL_MODELS_7D', JSON.stringify(Q.prepare(`SELECT model, COUNT(*) c FROM modelstats WHERE at>=? GROUP BY model ORDER BY c DESC LIMIT 12`).all(d7)));
console.log('END4');
