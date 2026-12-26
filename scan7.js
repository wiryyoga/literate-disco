'use strict';
const db = require('/opt/premier/db.js');
const Q = db.db;
const now = Date.now(); const d7 = now - 7 * 86400000;
const rows = Q.prepare(`SELECT data FROM chats WHERE at>=? ORDER BY at DESC LIMIT 1500`).all(d7);
const modelUse = {}; const st = { chats: 0, u: 0, a: 0, uChars: 0, aChars: 0 };
for (const r of rows) {
  if (!r.data) continue;
  let d; try { d = JSON.parse(r.data); } catch { continue; }
  if (!d) continue;
  const msgs = d.msgs || []; if (!msgs.length) continue;
  st.chats++;
  for (const m of msgs) {
    if (m.r === 'u') { st.u++; st.uChars += String(m.t || '').length; }
    else if (m.r === 'a') {
      st.a++; st.aChars += String(m.t || '').length;
      if (m.m) modelUse[m.m] = (modelUse[m.m] || 0) + 1;
    }
  }
}
console.log('CHAT_MODEL_SHARE', JSON.stringify(Object.entries(modelUse).sort((a, b) => b[1] - a[1]).slice(0, 12)));
console.log('CHAT_SAMPLE', JSON.stringify({ chats: st.chats, userMsgs: st.u, asstMsgs: st.a, avgUserChars: Math.round(st.uChars / Math.max(1, st.u)), avgAsstChars: Math.round(st.aChars / Math.max(1, st.a)) }));
console.log('END7');
