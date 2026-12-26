'use strict';
const db = require('/opt/premier/db.js');
const Q = db.db;
const now = Date.now(); const d7 = now - 7 * 86400000;

// распределение in_tok по корзинам (API, все модели)
console.log('API_BUCKETS', JSON.stringify(Q.prepare(`
  SELECT CASE WHEN in_tok IS NULL OR in_tok=0 THEN '0) no data'
    WHEN in_tok < 10000 THEN '1) <10k'
    WHEN in_tok < 50000 THEN '2) 10-50k'
    WHEN in_tok < 100000 THEN '3) 50-100k'
    WHEN in_tok < 200000 THEN '4) 100-200k'
    WHEN in_tok < 500000 THEN '5) 200-500k'
    ELSE '6) 500k+' END b, COUNT(*) c, COALESCE(SUM(in_tok),0) itok
  FROM api_log WHERE at>=? AND (model LIKE 'gpt%' OR model LIKE 'pro-gpt%') GROUP BY b ORDER BY b`).all(d7)));

// медиана-ish: 25/50/75 перцентили in_tok (упрощённо через сортировку в node)
const toks = Q.prepare(`SELECT in_tok FROM api_log WHERE at>=? AND (model LIKE 'gpt%' OR model LIKE 'pro-gpt%') AND in_tok > 0 ORDER BY in_tok`).all(d7).map(r => r.in_tok);
const p = (q) => toks[Math.min(toks.length - 1, Math.floor(toks.length * q))];
console.log('API_PCTL', JSON.stringify({ n: toks.length, p25: p(0.25), p50: p(0.5), p75: p(0.75), p95: p(0.95), max: toks[toks.length - 1] }));

// чат: модель из msgs[].m + размеры сообщений (образ последних 1500 чатов за 7 дней)
const rows = Q.prepare(`SELECT data FROM chats WHERE at>=? ORDER BY at DESC LIMIT 1500`).all(d7);
const modelUse = {}; const chatMsgs = { u: 0, a: 0, uChars: 0, aChars: 0 }; let chats = 0, big = 0;
for (const r of rows) {
  let d; try { d = JSON.parse(r.data); } catch { continue; }
  const msgs = d.msgs || []; if (!msgs.length) continue;
  chats++; if (msgs.length > 200) big++;
  for (const m of msgs) {
    if (m.r === 'u') { chatMsgs.u++; chatMsgs.uChars += String(m.t || '').length; }
    else if (m.r === 'a') {
      chatMsgs.a++; chatMsgs.aChars += String(m.t || '').length;
      if (m.m) modelUse[m.m] = (modelUse[m.m] || 0) + 1;
    }
  }
}
console.log('CHAT_MODEL_SHARE', JSON.stringify(Object.entries(modelUse).sort((a, b) => b[1] - a[1]).slice(0, 12)));
console.log('CHAT_SAMPLE', JSON.stringify({ chats, bigChats: big, userMsgs: chatMsgs.u, asstMsgs: chatMsgs.a, avgUserChars: Math.round(chatMsgs.uChars / Math.max(1, chatMsgs.u)), avgAsstChars: Math.round(chatMsgs.aChars / Math.max(1, chatMsgs.a)) }));
console.log('END6');
