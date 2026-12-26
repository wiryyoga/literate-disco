'use strict';
// No raw account identifiers or payment details in the report. The digest changes
// when the balances, outstanding invoices, manual periods or settings change.
const crypto=require('node:crypto');
const fingerprint=m=>crypto.createHash('sha256').update(JSON.stringify([m.baseUrl,m.modelId,m.native,m.nativeUrl,m.apiKey])).digest('hex');
function toolKey(kind,s={}){
 const im=s.image||{};
 const values=kind==='search'?[s.provider||'duckduckgo',s.key||'',s.folder||s.folderId||'']:
   [im.mode||'auto',im.baseUrl,im.modelId,im.apiKey,im.size,im.extra];
 return crypto.createHash('sha256').update(JSON.stringify([kind,...values])).digest('hex');
}
function inspect(db,now=Date.now()) {
 const q=(sql,...args)=>db.prepare(sql).get(...args);
 const kv=k=>JSON.parse(q('SELECT v FROM kv WHERE k=?',k)?.v||'null');
 const table=name=>!!q("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",name);
 const settings=kv('cost:settings'),models=kv('models')||[],rates=settings?.rates||[];
 const enabled=r=>models.some(m=>m.id===r.id&&fingerprint(m)===r.sig);
 const digest=crypto.createHash('sha256');
 const record=x=>digest.update(JSON.stringify(x)+'\n');record(settings);
 const data={configured:!!settings,enabledModels:rates.filter(enabled).length,staleModels:rates.filter(r=>!enabled(r)).length,globalLimitsSet:!!(settings?.day&&settings?.month),previousCutover:kv('cost:cutover')?.at||null,accountsWithLegacyCredit:0,packs:0,resets:0,activePlans:0,paidPeriods:0,manualOrUnmatchedPeriods:0,pendingLegacyInvoices:0,unsettledLive:0,stopped:!!kv('cost:stop')};
 for(const row of db.prepare('SELECT id,data FROM users ORDER BY id').iterate()){
  const u=JSON.parse(row.data),packs=(u.msgPacks||[]).filter(p=>p.left>0&&p.until>now);
  const resets=Number(u.resetBal||0),bonus=u.refBonus?.n>0&&u.refBonus?.until>now?u.refBonus:null;
  const extension=u.msgExt?.limit>0&&u.msgExt.until>now?u.msgExt:null;
  if(packs.length||resets>0||bonus||u.ultra?.bal>0||extension){data.accountsWithLegacyCredit++;record(['legacy',row.id,packs,resets,bonus,u.ultra?.bal,extension]);}
  data.packs+=packs.length;data.resets+=resets;
  if(u.plan&&u.plan!=='free'&&u.until>now)data.activePlans++;
 }
 if(table('entitlements')){
  for(const r of db.prepare(`SELECT e.id,e.kind,e.pay_id,e.starts,e.ends,e.uid,e.team_id,e.plan,p.data FROM entitlements e LEFT JOIN payments p ON p.id=e.pay_id AND p.status='CONFIRMED' WHERE e.kind IN ('plan','bonus') AND e.revoked IS NULL AND e.ends>? ORDER BY e.id`).iterate(now)){
   const pay=r.data&&JSON.parse(r.data);
   if(r.kind==='plan'&&pay?.applied&&!pay.revoked&&pay.amount>0&&(r.team_id?pay.team?.teamId===r.team_id:pay.uid===r.uid))data.paidPeriods++;
   else{data.manualOrUnmatchedPeriods++;record(['manual',r]);}
  }
 }
 for(const p of db.prepare(`SELECT id,data FROM payments WHERE status='PENDING' AND json_extract(data,'$.plan') IN ('pack','credits','reset') ORDER BY id`).iterate()){data.pendingLegacyInvoices++;record(['invoice',p]);}
 if(table('cost_calls'))data.unsettledLive=q("SELECT count(*) n FROM cost_calls WHERE mode='live' AND actual IS NULL").n;
 data.staleTools=['search','image'].filter(k=>settings?.[k]!=null&&settings.toolKeys?.[k]!==toolKey(k,kv('settings')||{}));
 data.blockers=[];
 if(data.staleTools.length)data.blockers.push('tool_rates');
 if(!data.enabledModels||data.staleModels)data.blockers.push('model_rates');
 if(!data.globalLimitsSet)data.blockers.push('global_caps');
 if(data.stopped||data.unsettledLive)data.blockers.push('unsettled');
 if(data.pendingLegacyInvoices)data.blockers.push('pending_invoices');
 data.needsReview=!!(data.accountsWithLegacyCredit||data.manualOrUnmatchedPeriods);
 if(data.needsReview)data.reviewCode=digest.digest('hex').slice(0,24);
 return data;
}
function check(db,now,approval=process.env.PREMIER_COST_REVIEW){
 const r=inspect(db,now);
 if(r.blockers.length)throw Error('Переход на live заблокирован: '+r.blockers.join(', ')+'. Проверьте node cost-preflight.js в режиме shadow.');
 if(r.needsReview&&approval!==r.reviewCode)throw Error('Переход на live: проверьте остатки и сроки через node cost-preflight.js. Требуется актуальный PREMIER_COST_REVIEW.');
 return r;
}
module.exports=Object.assign(inspect,{check,fingerprint,toolKey});
if(require.main===module){
 const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(require('node:path').join(__dirname,'data','premier.db'),{readOnly:true});
 try{
  db.exec('BEGIN');const result=inspect(db);db.exec('COMMIT');console.log(JSON.stringify(result,null,2));
  if(result.blockers.length||result.needsReview&&!result.previousCutover&&process.env.PREMIER_COST_REVIEW!==result.reviewCode)process.exitCode=2;
 }finally{db.close();}
}
