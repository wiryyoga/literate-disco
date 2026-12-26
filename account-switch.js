'use strict';
// Only the current login has a browser credential. A parked row has no usable
// browser token and shares the same expiry / revocation rules as any login.
const crypto = require('node:crypto');
const LIMIT = 4;
const random = () => crypto.randomBytes(32).toString('hex');
const hash = s => crypto.createHash('sha256').update(s).digest('hex');
const fail = (status, code) => Object.assign(new Error(code), { status, code });
module.exports = function accountSwitch(store) {
  const {db, tx, users, sessions} = store;
  db.exec(`CREATE TABLE IF NOT EXISTS account_slots (
    h TEXT PRIMARY KEY REFERENCES sessions(h) ON UPDATE CASCADE ON DELETE CASCADE,
    device TEXT NOT NULL, active INTEGER NOT NULL CHECK(active IN (0,1))
  );
  CREATE UNIQUE INDEX IF NOT EXISTS account_current ON account_slots(device) WHERE active=1;
  CREATE INDEX IF NOT EXISTS account_device ON account_slots(device);
  CREATE TRIGGER IF NOT EXISTS account_close_device AFTER DELETE ON account_slots WHEN OLD.active=1 BEGIN
    DELETE FROM sessions WHERE h IN (SELECT h FROM account_slots WHERE device=OLD.device);
  END;`);
  const q = sql => db.prepare(sql);
  const slot = q('SELECT device,active FROM account_slots WHERE h=?');
  const siblings = q(`SELECT h, uid, exp, active FROM account_slots JOIN sessions USING(h)
     WHERE device=? AND exp>? ORDER BY active DESC,account_slots.rowid`);
  const add = q('INSERT INTO account_slots(h,device,active) VALUES(?,?,?)');
  const set = q('UPDATE account_slots SET active=? WHERE h=?');
  const rotate = q('UPDATE sessions SET h=? WHERE h=?');
  function get(h) {
    const s = sessions.get(h);
    if (!s || slot.get(h)?.active === 0) throw fail(401,'signed_out');
    const u = users.get(s.uid);
    if (!u || u.banned) throw fail(401,'signed_out');
    return { ...s, h, u };
  }
  function list(h) {
    const a = get(h), group = slot.get(h);
    if (!group) return [a];
    return siblings.all(group.device, Date.now()).map(r => ({...r, u:users.get(r.uid)})).filter(r => r.u && !r.u.banned);
  }
  function describe(h) {
    return {limit:LIMIT, accounts:list(h).map(({u},i)=>({id:u.id,login:u.login,name:u.name || u.login,current:i===0}))};
  }
  function park(h) {
    set.run(0,h);
    rotate.run(random(),h);
  }
  function activate(row) {
    const token = random();
    rotate.run(hash(token),row.h);
    set.run(1,hash(token));
    return {token, exp:row.exp, uid:row.uid};
  }
  function attach(h,uid,ttl) {
    return tx(() => {
      const rows=list(h), existing=rows.find(r=>r.uid===uid);
      if (!existing && rows.length>=LIMIT) throw fail(409,'accounts_full');
      const u=users.get(uid);
      if(!u || u.banned) throw fail(403,'unavailable');
      const g=slot.get(h)?.device || random();
      if (!slot.get(h)) add.run(h,g,1);
      if (existing?.h===h) return activate(existing);
      park(h);
      if (existing) return activate(existing);
      const exp=Date.now()+ttl, token=random();
      sessions.put(hash(token),uid,exp);
      add.run(hash(token),g,1);
      return {token,exp,uid};
    });
  }
  function change(h, action, uid) {
    return tx(() => {
      const rows=list(h), target=rows.find(r=>r.uid===uid);
      if (action==='all') {
        sessions.del(h); // the trigger drops all parked rows too
        return {signedOut:true, closed:rows.map(r=>r.uid)};
      }
      if (!target) throw fail(404,'unavailable');
      if (action==='switch') {
        if (target.h===h) return {uid};
        park(h); return activate(target);
      }
      if (action!=='remove') throw fail(400,'invalid_action');
      if (target.h!==h) { sessions.del(target.h); return {uid:rows[0].uid,closed:[uid]}; }
      if (rows.length===1) { sessions.del(h); return {signedOut:true,closed:[uid]}; }
      set.run(0,h); sessions.del(h);
      return {...activate(rows[1]),closed:[uid]};
    });
  }
  // One-time intent issued only by an explicit, same-origin action. An OAuth
  // callback started in another browser login cannot join this group.
  const pending=new Map();
  function begin(h,provider) {
    if (list(h).length>=LIMIT) throw fail(409,'accounts_full');
    const now=Date.now();
    for (const [k,v] of pending) if(v.exp<=now || (v.h===h && v.provider===provider)) pending.delete(k);
    if(pending.size>=10000) throw fail(429,'busy');
    const state='add.'+random();
    pending.set(state,{h,provider,exp:now+600000});
    return state;
  }
  function consume(h,provider,state) {
    if(!state.startsWith('add.')) return !h;
    const v=pending.get(state);
    if(!v || v.exp<=Date.now() || v.h!==h || v.provider!==provider) return false;
    pending.delete(state);
    try {return list(h).length<LIMIT;} catch {return false;}
  }
  return {describe,attach,change,begin,consume,grouped:h=>!!slot.get(h),parked:h=>slot.get(h)?.active===0};
};
