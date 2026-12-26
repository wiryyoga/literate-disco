'use strict';
// All persisted amounts are integer nano-USD. Never derive money from a rendered percentage.
const N=1e9,DAY=86400000,crypto=require('node:crypto');
const mode=process.env.PREMIER_COST_MODE||'legacy';
if(!['live','shadow','legacy'].includes(mode))throw Error('Invalid PREMIER_COST_MODE');
const live=mode==='live', enabled=mode!=='legacy';
const valid=n=>Number.isSafeInteger(n)&&n>=0;
function money(v){
 if(!['number','string'].includes(typeof v)||!/^\d+(?:\.\d+)?(?:e[+-]?\d{1,2})?$/i.test(String(v))||String(v).length>45)return null;
 const [s,e]=String(v).toLowerCase().split('e'), exp=9+(+e||0)-(s.split('.')[1]?.length||0), a=BigInt(s.replace('.',''));
 const n=Number(exp>=0?a*10n**BigInt(exp):(a+10n**BigInt(-exp)-1n)/10n**BigInt(-exp));return valid(n)&&n<=1e15?n:null;
}
function price(usage,rate={},native=false){
 if(!usage||typeof usage!=='object')return null;
 // BYOK may bill an external key separately; a router fee alone is not the total.
 if(usage.is_byok===true)return null;
 const direct=money(usage.cost);if(direct!=null && rate.source!=='tokens')return {n:direct,source:'usage.cost'};
 if(rate.source!=='tokens'&&rate.source!=='both')return null;
 if(rate.source==='both'&&usage.cost!=null)return null;
 // Cannot price a separate cache write, audio or server-side tool using just three token rates.
 if(usage.deferred_tools_details||usage.server_tool_use||usage.cost_details?.server_tool_cost||
  [usage.input_tokens_details,usage.prompt_tokens_details,usage.output_tokens_details,usage.completion_tokens_details].some(x=>x?.cache_write_tokens||x?.audio_tokens))return null;
 const input=usage.prompt_tokens??usage.input_tokens,output=usage.completion_tokens??usage.output_tokens,cache=usage.prompt_tokens_details?.cached_tokens??usage.input_tokens_details?.cached_tokens??usage.cache_read_input_tokens??0;
 if(![input,output,cache].every(valid)||usage.cache_creation_input_tokens||(!native&&cache>input)||(!input&&!output&&!cache))return null;
 const rates=[rate.input,rate.output,cache?rate.cached:0].map(money);if(rates.includes(null))return null;
 const n=Number(([native?input:input-cache,output,cache].reduce((a,t,i)=>a+BigInt(t)*BigInt(rates[i]),0n)+999999n)/1000000n);
 return valid(n)?{n,source:'tokens'}:null;
}
const defaults={fx:110,share:30,free:0,day:0,month:0,image:null,search:null,rates:[]};
function validate(b){
 const c={};for(const k of ['fx','share','free','day','month','image','search']){
  const v=b[k];if((k==='image'||k==='search')&&v==null){c[k]=null;continue;}
  if(typeof v!=='number'||money(v)==null)throw Error('Проверьте поле '+k); c[k]=v;
 }
 if(c.fx<1||c.share<0.01||c.share>100||c.free>100||c.day>c.month||!Array.isArray(b.rates)||b.rates.length>5000)throw Error('Проверьте курс, долю и ограничения');
 const ids=new Set();c.rates=b.rates.map(r=>{
  if(!r||typeof r.id!=='string'||!r.id||ids.has(r.id)||!['direct','both','tokens'].includes(r.source)||!money(r.max)||!valid(r.cap)||!r.cap||r.cap>128000)throw Error('Проверьте модель, резерв и потолок ответа');ids.add(r.id);
  const x={id:r.id,max:+r.max,cap:r.cap,source:r.source};
  if(r.source!=='direct')for(const k of ['input','output','cached']){if(money(r[k])==null)throw Error('Нужны все три цены за 1 млн токенов');x[k]=+r[k];}
  return x;
 });return c;
}
const pct=(n,total)=>total?Math.round(n/total*1e6)/1e4:0;
const fail=msg=>{throw Object.assign(Error(msg),{budget:true,status:402})};
const startDay=now=>Math.floor((now+10800000)/DAY)*DAY-10800000;
const startMonth=now=>Date.parse(new Date(now+10800000).toISOString().slice(0,7)+'-01T00:00:00+03:00');
const preflight=require('./cost-preflight'),{fingerprint}=preflight;
function create(store,{planOf,teams,ent}){
 const {db,tx}=store,q=s=>db.prepare(s),cfg=()=>store.kv.get('cost:settings',defaults);
 db.exec(`CREATE TABLE IF NOT EXISTS cost_windows (id TEXT PRIMARY KEY,cap INTEGER NOT NULL CHECK(cap>=0),created INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS cost_calls (id TEXT PRIMARY KEY,uid TEXT NOT NULL,window TEXT NOT NULL,task TEXT NOT NULL,kind TEXT NOT NULL,model TEXT NOT NULL,at INTEGER NOT NULL,mode TEXT NOT NULL,hold INTEGER NOT NULL,actual INTEGER,charged INTEGER NOT NULL DEFAULT 0,source TEXT NOT NULL,provider_id TEXT,refund INTEGER NOT NULL DEFAULT 0,updated INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS cost_window ON cost_calls(window,mode);
 CREATE INDEX IF NOT EXISTS cost_global ON cost_calls(mode,at);
 CREATE INDEX IF NOT EXISTS cost_history ON cost_calls(uid,at);
 CREATE INDEX IF NOT EXISTS cost_task ON cost_calls(task);
 CREATE TABLE IF NOT EXISTS cost_seats (pay TEXT PRIMARY KEY, team TEXT NOT NULL, target TEXT NOT NULL, extra INTEGER NOT NULL CHECK(extra>=0));
 CREATE INDEX IF NOT EXISTS cost_seat_target ON cost_seats(team,target);
 CREATE TABLE IF NOT EXISTS cost_grants (pay TEXT PRIMARY KEY, cap INTEGER NOT NULL, created INTEGER NOT NULL);`);
 const toolSettings=()=>store.kv.get('settings',{})||{};
 const toolCurrent=(kind,c,st)=>c[kind]!=null&&c.toolKeys?.[kind]===preflight.toolKey(kind,st);
 const toolReady=(kind,st)=>toolCurrent(kind,cfg(),st);
 function save(b){const c=validate(b);const st=toolSettings();
  c.toolKeys=Object.fromEntries(['image','search'].filter(k=>c[k]!=null).map(k=>[k,preflight.toolKey(k,st)]));const ms=store.kv.get('models',[]);for(const r of c.rates){const m=ms.find(m=>m.id===r.id);if(!m)throw Error('Модель удалена');r.sig=fingerprint(m);}store.kv.set('cost:settings',c);return true;}
 const amount=(rub,c)=>!Number.isSafeInteger(Math.round(+rub*100))||+rub<0?0:Number(BigInt(Math.round(+rub*100))*BigInt(Math.round(c.share*10000))*100000n/BigInt(Math.round(c.fx*10000))); // kopecks × percent / FX / 10⁴ × 10⁹
 // Freeze the exchange rate once per invoice. Team seats are an addition to the
 // current window, not a second full grant on the next renewal.
 function grant(it,now=Date.now(),migration=false){
  if(!live||!it?.id||it.status!=='CONFIRMED'||!(it.amount>0)||!it.applied||it.revoked||it.status==='CHARGEBACKED')return;
  const n=amount(it.amount,cfg());if(!valid(n))return;
  const team=it.plan==='team'&&it.team?.teamId;
  const rows=ent.live(team?{team}:{uid:it.uid},now).filter(r=>r.kind==='plan');
  const own=rows.find(r=>r.pay_id===String(it.id)),active=rows.find(r=>r.starts<=now&&r.ends>now);
  const T=it.team;
  const target=team&&active&&active.pay_id!==String(it.id)&&T.prevUntil>now&&T.delta>0?active:null;
  let extra=0;
  if(target){
   if(!T.ms)extra=n;
   else if(!T.recalc&&T.prorate>0)extra=Math.min(n,amount(T.prorate,cfg()));
   else {const add=T.delta*(T.prevUntil-(it.paid||now));extra=Math.floor(n*(add/(add+T.ms*(T.recalc?.seats||T.seats))));}
  }
  if(!own&&!extra)return;
  const remaining=(v,row)=>migration&&row?.starts<now?Number(BigInt(v)*BigInt(row.ends-now)/BigInt(row.ends-row.starts)):v;
  const base=own?remaining(n-extra,own):0;
  if(!valid(base)||!valid(extra))return;
  const inserted=q('INSERT OR IGNORE INTO cost_grants VALUES(?,?,?)').run(String(it.id),base,now).changes;
  if(inserted&&extra)q('INSERT INTO cost_seats VALUES(?,?,?,?)').run(String(it.id),team,target.pay_id,remaining(extra,target));
 }
 function migrate(){
  if(!live||store.kv.get('cost:cutover',null))return;
  tx(()=>{
   if(store.kv.get('cost:cutover',null))return;
   const now=Date.now(),audit=preflight.check(db,now);
   validate(cfg());
   const ids=q(`SELECT DISTINCT pay_id FROM entitlements WHERE revoked IS NULL AND
       ((kind='plan' AND ends>?) OR (kind='seats' AND units>0))`).all(now);
   for(const r of ids)grant(store.payments.get(r.pay_id),now,true);
   store.kv.set('cost:cutover',{at:now,invoices:ids.length,review:audit.reviewCode||null});
  });
 }
 function seatExtra(team,target){
  return q(`SELECT coalesce(sum(s.extra),0) n FROM cost_seats s JOIN entitlements e
    ON e.team_id=s.team AND e.pay_id=s.pay AND e.kind='seats' AND e.revoked IS NULL
    JOIN payments p ON p.id=s.pay AND p.status!='CHARGEBACKED' WHERE s.team=? AND s.target=?`).get(team,target).n;
 }
 function budget(u,c,now){
  const plan=planOf(u),d=startDay(now);if(plan.id==='free'){
   const id=`${mode}:free:${u.id}:${d}`,cap=money(c.free);
   if(enabled)q('INSERT INTO cost_windows VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET cap=excluded.cap WHERE cap!=excluded.cap').run(id,cap,now);
   return {id,cap,end:d+DAY};
  }
  const seat=plan.team!=null?teams.seatOf(u.id,now):null;
  const row=ent.live(seat?{team:seat.team}:{uid:u.id},now).find(r=>r.starts<=now&&r.ends>now&&r.plan===(seat?'team':plan.id));
  if(!row)return {id:`${mode}:missing:${u.id}`,cap:0,end:plan.until||d+DAY};
  const pay=store.payments.get(row.pay_id),holder=seat?'team:'+seat.team:'user:'+u.id;
  const paid=pay?.applied&&!pay.revoked&&pay.status!=='CHARGEBACKED'&&row.kind==='plan'&&(seat?pay.plan==='team':pay.uid===u.id&&pay.plan!=='team');
  const id=mode+':'+JSON.stringify([holder,row.pay_id,row.kind]);
  let cap=0;
  if(paid){const g=q('SELECT cap FROM cost_grants WHERE pay=?').get(row.pay_id);cap=g?.cap??(live?0:amount(pay.amount,c));}
  else if(!pay||row.kind==='bonus'){
   // Explicitly granted time is a subsidy, prorated and capped at one plan term.
   const days=Math.max(1,plan.days||30),cutover=store.kv.get('cost:cutover',null)?.at||0;
   const start=Math.max(row.starts,cutover),duration=Math.max(0,row.ends-start);
   cap=amount(plan.price*Math.min(1,duration/(days*DAY)),c);
  }
  if(!valid(cap))cap=0;
  const saved=q('SELECT cap FROM cost_windows WHERE id=?').get(id);
  if(!saved&&cap>0&&enabled)q('INSERT OR IGNORE INTO cost_windows VALUES(?,?,?)').run(id,cap,now);
  const total=(paid?cap:(cap?saved?.cap??cap:0))+(seat?seatExtra(seat.team,row.pay_id):0);
  return {id,cap:valid(total)?total:0,end:row.ends,team:!!seat,subsidized:!paid};
 }
 function balance(u,c=cfg(),now=Date.now()){
  const w=budget(u,c,now),s=q('SELECT coalesce(sum(charged),0) spent,coalesce(sum(hold),0) held FROM cost_calls WHERE window=? AND mode=?').get(w.id,mode);
  return {...w,...s,left:Math.max(0,w.cap-s.spent-s.held)};
 }
 const quota=u=>tx(()=>{const w=balance(store.users.get(u.id)||u),out=!w.left,p=w.cap?Math.min(100,pct(w.spent,w.cap)):100;
  return {metered:true,unlimited:false,pct:p,left:Math.min(100,pct(w.left,w.cap)),held:pct(w.held,w.cap),state:out?'full':p>=80?'warn':'ok',blocked:[],out,bonus:false,ends:w.end,shared:!!w.team};});
 // Snapshot the base at reservation: later seat changes must not rewrite past receipts.
 if(!q('PRAGMA table_info(cost_calls)').all().some(x=>x.name==='basis'))db.exec('ALTER TABLE cost_calls ADD COLUMN basis INTEGER');
 const globalSpend=since=>q('SELECT coalesce(sum(coalesce(actual,hold)),0) n FROM cost_calls WHERE mode=? AND (at>=? OR actual IS NULL)').get(mode,since).n;
 function reserve(uid,model,task,kind='chat',settings){
  if(!enabled)return null;
  return tx(()=>{
   const u=store.users.get(uid),now=Date.now(),c=cfg();if(!u||u.frozen)fail('Аккаунт недоступен');
   const w=balance(u,c,now),tool=['search','image'].includes(kind),rate=c.rates.find(r=>r.id===model.id&&r.sig===fingerprint(model)),hold=money(tool?(toolCurrent(kind,c,settings||toolSettings())?c[kind]:null):rate?.max);
   if(live){
    if(!w.cap||!w.left)fail('Лимит исчерпан.');
    if(!tool&&planOf(u).id==='free'&&(!Array.isArray(model.plans)||!model.plans.includes('free')))fail('Модель недоступна на текущем тарифе.');
    if(!tool&&!rate)fail('Изменились параметры подключения. Проверьте стоимость модели.');
    if(hold==null)fail('Для этого подключения не настроена стоимость. Обратитесь к администратору.');
    if(hold>w.left)fail('Остатка лимита недостаточно для резерва. Выберите другую модель или дождитесь обновления.');
    if(!c.day||!c.month||globalSpend(startDay(now))+hold>money(c.day)||globalSpend(startMonth(now))+hold>money(c.month))fail('Достигнут общий лимит расходов сервиса.');
   }
   const id=crypto.randomUUID();q(`INSERT INTO cost_calls(id,uid,window,task,kind,model,at,mode,hold,source,updated,basis) VALUES(?,?,?,?,?,?,?,?,?,'pending',?,?)`).run(id,uid,w.id,task,kind,tool?kind:model.id,now,mode,hold??0,now,w.cap);
   return {id,kind,rate:rate||{source:'direct'},hold,cap:w.cap};
  });
 }
 function observe(t,j){if(!t||!j)return;const x=j.response||(typeof j.message==='object'&&j.message)||j;
  if(typeof x.id==='string'&&x.id.length<=180&&!t.pid){t.pid=x.id;q('UPDATE cost_calls SET provider_id=? WHERE id=?').run(t.pid,t.id);}
  if(j.type==='message_start'||j.type==='response.created'||j.type==='response.in_progress')t.partial=true;
  if(['response.completed','response.incomplete','response.failed'].includes(j.type)&&x.usage){t.partial=false;t.usage=undefined;}
  if(j.type==='message_delta'&&valid(j.usage?.output_tokens)){
   t.partial=false;
   // Keep input counters but never a preliminary router cost from message_start.
   if(t.usage)delete t.usage.cost;
  }
  if(Array.isArray(j.choices)){
   // Chat chunks may contain provisional usage, including a provisional zero.
   // A final priced chunk must be the last choice, a usage trailer or a whole reply.
   const final=j.choices.some(c=>c?.finish_reason!=null||c?.message!=null);
   if(final||(!j.choices.length&&x.usage)){t.partial=false;t.usage=undefined;}
   else if(j.choices.length&&x.usage)t.partial=true;
  }
  if(x.usage&&typeof x.usage==='object')t.usage={...t.usage,...x.usage};
 }
 function finish(t,result,refund=false){if(!t)return;return tx(()=>{
  const a=q('SELECT * FROM cost_calls WHERE id=?').get(t.id);if(!a||a.actual!=null)return false;
  if(!result||!valid(result.n)){q("UPDATE cost_calls SET source='review',refund=max(refund,?),updated=? WHERE id=?").run(+refund,Date.now(),t.id);return false;}
  const charged=a.mode!=='live'||refund||a.refund?0:Math.min(result.n,a.hold);
  q('UPDATE cost_calls SET actual=?,charged=?,hold=0,source=?,updated=?,refund=max(refund,?) WHERE id=?').run(result.n,charged,result.source+(result.n>a.hold?':over':''),Date.now(),+refund,t.id);
  if(a.mode==='live'&&result.n>a.hold)store.kv.set('cost:stop',{at:Date.now(),id:t.id});
  return true;
 });}
 function settle(t,ok=true,native=false){if(!t)return;const p=t.partial?null:price(t.usage,t.rate,native);finish(t,p,!ok);return p;}
 function rejected(t,status){if(!t)return;if([400,401,403,404,405,413,415,422,429].includes(status))finish(t,{n:0,source:'rejected'},true);else finish(t,null,true);}
 function refund(task,keepFirst=false){if(enabled&&task)q(`UPDATE cost_calls SET charged=0,refund=1 WHERE task=? AND (?=0 OR id NOT IN
  (SELECT id FROM cost_calls WHERE task=? AND refund=0 AND (charged>0 OR actual IS NULL) ORDER BY at,rowid LIMIT 1))`).run(task,+keepFirst,task);}
 function total(task){return q('SELECT coalesce(sum(charged),0) n,sum(actual IS NULL) pending FROM cost_calls WHERE task=?').get(task);}
 function receipt(task){
  const parts=q(`SELECT window,coalesce(basis,cap) base,sum(charged) n,max(actual IS NULL) pending FROM cost_calls
    LEFT JOIN cost_windows ON cost_windows.id=window WHERE task=? AND mode='live' GROUP BY window,base ORDER BY min(at)`).all(task);
  return {quotaParts:parts.map(x=>pct(x.n,x.base)),quotaPending:parts.some(x=>x.pending)};
 }
 function history(uid){return q(`SELECT task,min(kind) kind,min(at) at,sum(charged) n,max(actual IS NULL) pending,coalesce(basis,cap) base FROM cost_calls LEFT JOIN cost_windows ON cost_windows.id=window WHERE uid=? AND mode='live' GROUP BY task,window,base ORDER BY at DESC LIMIT 50`).all(uid).map(r=>({at:r.at,kind:r.kind,pending:!!r.pending,pct:pct(r.n,r.base)}));}
 const stopped=()=>store.kv.get('cost:stop',null);
 function report(){const now=Date.now(),c=cfg(),ms=store.kv.get('models',[]);return {mode,stop:stopped(),staleTools:['image','search'].filter(k=>c[k]!=null&&!toolCurrent(k,c,toolSettings())),config:{...c,toolKeys:undefined,rates:c.rates.map(({sig,...r})=>({...r,stale:!ms.some(m=>m.id===r.id&&fingerprint(m)===sig)}))},models:ms.map(({id,name})=>({id,name})),day:globalSpend(startDay(now))/N,month:globalSpend(startMonth(now))/N,
  totals:q(`SELECT mode,kind,model,count(*) calls,sum(actual) actual,sum(charged) charged,sum(hold) held,sum(actual IS NULL) pending FROM cost_calls WHERE at>=? GROUP BY mode,kind,model ORDER BY actual DESC LIMIT 300`).all(startMonth(now)),
  review:q('SELECT id,mode,uid,model,at,kind,hold,provider_id,source,refund FROM cost_calls WHERE actual IS NULL ORDER BY at LIMIT 100').all(),
  recent:q('SELECT id,mode,uid,model,at,kind,actual,charged,source,provider_id FROM cost_calls ORDER BY at DESC LIMIT 80').all()};}
 function resolve(id,usd,refund){const n=money(usd),row=q('SELECT * FROM cost_calls WHERE id=?').get(String(id));if(!row||row.actual!=null||n==null||row.at>Date.now()-1800000&&row.source==='pending')throw Error('Сверка недоступна: проверьте сумму или дождитесь завершения запроса');return finish({id},{n,source:'manual'},!!refund);}
 function open(...args){if(!enabled)return null;return tx(()=>{if(live&&stopped())fail('Платные запросы приостановлены для сверки расходов.');return reserve(...args);});}
 async function tool(ch,kind,fn,settings){
  if(!enabled)return fn();
  if(!ch?.uid||!ch.task)throw Error('Для инструмента не определён бюджет задачи');
  if(!['image','search'].includes(kind))throw Error('Неизвестный вид расхода');
  const t=open(ch.uid,{},ch.task,kind,settings);
  try{
   const x=await fn(),u=kind==='image'?x?.providerUsage:null;
   // A malformed or BYOK cost is not the fixed tariff. Leave it for review.
   const fixed=t.hold==null?null:{n:t.hold,source:'fixed'};
   finish(t,u&&(u.is_byok===true||Object.hasOwn(u,'cost'))?price(u):fixed);
   return x;
  }catch(e){finish(t,null,true);throw e;}
 }
 return {mode,live,enabled,cfg,grant,migrate,receipt,save,quota,open,observe,finish,settle,rejected,refund,total,history,report,resolve,tool,toolReady,stopped,resume:()=>store.kv.set('cost:stop',null)};
}
module.exports={create,money,price,mode,live,enabled,validate};
