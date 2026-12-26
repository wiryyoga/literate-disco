'use strict';
const db = require('/opt/premier/db.js');
const Q = db.db;
const now = Date.now(); const d7 = now - 7 * 86400000;

console.log('API_PEAK_MIN2', JSON.stringify(Q.prepare(`SELECT strftime('%m-%d %H:%M', at/1000, 'unixepoch') mm, COUNT(*) c FROM api_log WHERE at>=? GROUP BY mm ORDER BY c DESC LIMIT 6`).all(d7)));

const mrow = Q.prepare("SELECT v FROM kv WHERE k='models'").get();
let models = []; try { models = JSON.parse(mrow ? mrow.v : '[]'); } catch { console.log('models parse err'); }
const gpt = models.filter(m => /gpt/i.test(String(m.name || '')) || /gpt/i.test(String(m.modelId || '')));
const gptIds = gpt.map(m => m.id);
console.log('GPT_MODELS', JSON.stringify(gpt.map(m => ({ id: m.id, name: m.name, modelId: m.modelId }))));

const ph = gptIds.map(() => '?').join(',');
if (ph) {
  const a = [d7, ...gptIds];
  console.log('MS_GPT_KINDS', JSON.stringify(Q.prepare(`SELECT kind, COUNT(*) c, ROUND(AVG(ms)) avg_ms FROM modelstats WHERE at>=? AND model IN (${ph}) GROUP BY kind`).all(a)));
  console.log('MS_GPT_PEAK_MIN', JSON.stringify(Q.prepare(`SELECT strftime('%m-%d %H:%M', at/1000, 'unixepoch') mm, COUNT(*) c FROM modelstats WHERE at>=? AND model IN (${ph}) GROUP BY mm ORDER BY c DESC LIMIT 6`).all(a)));
  console.log('MS_GPT_BY_DAY', JSON.stringify(Q.prepare(`SELECT date((at+10800000)/1000,'unixepoch') d, kind, COUNT(*) c FROM modelstats WHERE at>=? AND model IN (${ph}) GROUP BY d, kind ORDER BY d`).all(a)));
  console.log('MS_GPT_OK', JSON.stringify(Q.prepare(`SELECT model, kind, COUNT(*) c, ROUND(100.0*SUM(ok)/COUNT(*),1) okpct, ROUND(AVG(ms)) avg_ms FROM modelstats WHERE at>=? AND model IN (${ph}) GROUP BY model, kind ORDER BY c DESC LIMIT 12`).all(a)));
}
console.log('MS_ALL_7D', JSON.stringify(Q.prepare(`SELECT COUNT(*) c FROM modelstats WHERE at>=?`).get(d7)));

const rows = Q.prepare(`SELECT data FROM chats WHERE at>=? ORDER BY at DESC LIMIT 300`).all(d7);
let uc = 0, ucN = 0, ac = 0, acN = 0, ctx = 0, ctxN = 0;
for (const r of rows) {
  let d; try { d = JSON.parse(r.data); } catch { continue; }
  const msgs = d.msgs || [];
  for (const m of msgs) {
    if (m.r === 'u') { uc += String(m.t || '').length; ucN++; }
    else if (m.r === 'a') { ac += String(m.t || '').length; acN++; }
  }
  let tot = 0; for (const m of msgs) tot += String(m.t || '').length;
  ctx += tot; ctxN++;
}
console.log('CHAT_SAMPLE', JSON.stringify({ chats: rows.length, userMsgs: ucN, avgUserChars: Math.round(uc / Math.max(1, ucN)), asstMsgs: acN, avgAsstChars: Math.round(ac / Math.max(1, acN)), avgChatChars: Math.round(ctx / Math.max(1, ctxN)) }));
console.log('END5');
