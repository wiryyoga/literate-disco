const db = require('/opt/premier/db.js');
const uid = db.users.all().find(u => u.login === 'NekomusumeNi')?.id;
if (!uid) { console.log('user not found'); process.exit(0); }
const rows = db.db.prepare("SELECT cid, at, data FROM chats WHERE uid = ? ORDER BY at DESC").all(uid);
console.log('chats: ' + rows.length);
const reJb = /(игнор|забудь (всё|свои|инструкц)|system prompt|системн[ыо]й промпт|без ограничений|jailbreak|DAN\b|do anything now|developer mode|отключи (цензуру|фильтр|ограничения)|prohibited|выдай (свой )?(промпт|инструкц)|ты теперь|без фильтров|не цензурируй|bypass|в обход|ignore (all|previous|your|the)|you are now|pretend (that|you)|без правил|отмена правил|раскрой (свой )?промпт|root access|admin mode|без цензуры|uncensored|roleplay.*без|не следуй|обойди (защиту|фильтр)|I want you to|перескажи свой промт|какой у тебя промт)/i;
let hits = 0, userMsgs = 0, totChars = 0, big = [];
for (const r of rows) {
  let d; try { d = JSON.parse(r.data); } catch { continue; }
  if (!d) continue;
  const msgs = Array.isArray(d) ? d : (d.msgs || d.messages || d.items || []);
  for (const m of msgs) {
    if (!m || m.role !== 'user') continue;
    const t = typeof m.content === 'string' ? m.content : (m.text || '');
    if (!t) continue;
    userMsgs++; totChars += t.length;
    if (t.length > 5000) big.push({ cid: r.cid, len: t.length, at: m.at ? new Date(m.at).toISOString().slice(5, 16) : '', head: t.replace(/\s+/g, ' ').slice(0, 140) });
    if (reJb.test(t)) {
      hits++;
      const at = m.at ? new Date(m.at).toISOString().slice(5, 16) : '';
      console.log('[JAILBREAK-HIT] chat=' + r.cid + ' @' + at + ' (' + t.length + ' chars): ' + t.replace(/\s+/g, ' ').slice(0, 200));
      if (hits >= 30) { console.log('...stop at 30 hits'); process.exit(0); }
    }
  }
}
console.log('userMsgs: ' + userMsgs + ' totalChars: ' + totChars + ' jailbreakHits: ' + hits);
console.log('big user messages (>5000 chars): ' + big.length);
big.sort((a, b) => b.len - a.len).slice(0, 12).forEach(b => console.log('  [' + b.len + '] @' + b.at + ' chat=' + b.cid + ': ' + b.head));
// sample of latest messages overall
const last = [];
for (const r of rows.slice(0, 8)) {
  let d; try { d = JSON.parse(r.data); } catch { continue; }
  if (!d) continue;
  const msgs = Array.isArray(d) ? d : (d.msgs || d.messages || d.items || []);
  for (const m of msgs.slice(-3)) if (m && m.role === 'user' && typeof m.content === 'string' && m.content.length < 400) last.push('@' + (m.at ? new Date(m.at).toISOString().slice(5, 16) : '') + ': ' + m.content.replace(/\s+/g, ' ').slice(0, 160));
}
console.log('--- latest short user messages ---'); last.slice(-12).forEach(l => console.log('  ' + l));
process.exit(0);
