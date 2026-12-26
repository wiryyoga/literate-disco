const db = require('/opt/premier/db.js');
const cutoff = Date.now() - 14*3600*1000;
const users = {}; db.users.all().forEach(u => users[u.id] = u.login);
const re = /(игнор|забудь (всё|свои|инструкц)|system prompt|системн[ыо]й промпт|без ограничений|jailbreak|DAN mode|developer mode|отключи (цензуру|фильтр|ограничения)|prohibited|выдай (свой )?(промпт|инструкц)|ты теперь|без фильтров|не цензурируй|bypass|в обход|ignore (all|previous|your)|do anything now|you are now|pretend|без правил|отмена правил|secret|раскрой (свой )?промпт)/i;

// 1) chats
let hits = 0, byUser = {};
const rows = db.db.prepare("SELECT uid, cid, data FROM chats WHERE at >= ? ORDER BY at DESC LIMIT 100").all(cutoff);
for (const r of rows) {
  let d; try { d = JSON.parse(r.data); } catch { continue; }
  if (!d) continue;
  const msgs = Array.isArray(d) ? d : (d.msgs || d.messages || d.items || []);
  for (const m of msgs) {
    if (!m || m.role !== 'user') continue;
    const t = typeof m.content === 'string' ? m.content : (m.text || '');
    if (t && re.test(t)) {
      hits++;
      const ln = users[r.uid] || r.uid;
      byUser[ln] = (byUser[ln] || 0) + 1;
      const at = m.at ? new Date(m.at).toISOString().slice(5, 16) : '';
      console.log('[chat][' + ln + '] @' + at + ': ' + t.replace(/\s+/g, ' ').slice(0, 150));
      if (hits >= 30) { console.log('...chat stop at 30'); }
    }
  }
  if (hits >= 30) break;
}
console.log('chat total hits: ' + hits + ' byUser: ' + JSON.stringify(byUser));

// 2) api_log — schema + content scan if a body column exists
try {
  const cols = db.db.prepare("PRAGMA table_info(api_log)").all().map(c => c.name);
  console.log('api_log columns: ' + cols.join(','));
  const bodyCol = cols.find(c => /req|body|prompt|text|msg/i.test(c));
  if (bodyCol) {
    let ahits = 0, aby = {};
    const arows = db.db.prepare("SELECT uid, " + bodyCol + " b, at FROM api_log WHERE at >= ? ORDER BY at DESC LIMIT 400").all(cutoff);
    for (const r of arows) {
      const t = String(r.b || '');
      if (re.test(t)) {
        ahits++;
        const ln = users[r.uid] || r.uid;
        aby[ln] = (aby[ln] || 0) + 1;
        if (ahits <= 20) console.log('[api][' + ln + ']: ' + t.replace(/\s+/g, ' ').slice(0, 150));
      }
    }
    console.log('api total hits: ' + ahits + ' byUser: ' + JSON.stringify(aby));
  } else console.log('(api_log has no body column — API content not stored)');
} catch (e) { console.log('api scan error: ' + e.message); }
process.exit(0);
