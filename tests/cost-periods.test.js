'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {copyApp,rm}=require('../test/helpers');
const DAY=86400000,model={id:'demo',baseUrl:'http://localhost',plans:['pro','free']};
const config={fx:100,share:40,free:0.5,day:100,month:500,image:null,search:null,rates:[{id:'demo',source:'direct',max:0.2,cap:1024}]};
function fixture(t,before,approve=false){
 t.mock.timers.enable({apis:['Date'],now:Date.UTC(2026,11,17,12)});
 const root=copyApp(),store=require(root+'/db'),teams=require(root+'/teams');
 for(const id of ['a','b'])store.users.put({id,login:id+'user'});
 store.kv.set('models',[model]);
 const old=process.env.PREMIER_COST_MODE;process.env.PREMIER_COST_MODE='live';let bill;
 try{bill=require(root+'/billing');}finally{if(old===undefined)delete process.env.PREMIER_COST_MODE;else process.env.PREMIER_COST_MODE=old;}
 t.after(()=>{bill.flush();store.db.close();rm(root);});
 bill.cost.save(config);before?.(store,bill);
 const init=()=>bill.init({loadSettings:()=>({}),saveSettings(){},onPaid(){}});
 if(approve){
  const audit=require(root+'/cost-preflight')(store.db);
  assert.throws(init,/PREMIER_COST_REVIEW/);assert.equal(store.kv.get('cost:cutover',null),null);
  const prev=process.env.PREMIER_COST_REVIEW;process.env.PREMIER_COST_REVIEW=audit.reviewCode;
  try{init()}finally{if(prev===undefined)delete process.env.PREMIER_COST_REVIEW;else process.env.PREMIER_COST_REVIEW=prev;}
 }else init();
 const cost=bill.cost;let n=0;
 const status=(id,value)=>bill.apply(store.payments.get(id),value);
 function buy(plan,amount,team){const id='bill'+(++n);store.payments.put({id,uid:'a',login:'auser',plan,days:team?.days??30,amount,status:'PENDING',created:Date.now(),team});return status(id,'CONFIRMED');}
 function seats(k,months){const qt=teams.quote(store.users.get('a'),k,months,bill.periods());return buy('team',qt.amount,{...qt,name:'Demo'});}
 const q=(uid='a')=>cost.quota(store.users.get(uid));
 const call=(task='task',uid='a')=>{const ticket=cost.open(uid,model,task);cost.observe(ticket,{usage:{cost:'0.100'}});cost.settle(ticket,true);return ticket;};
 return {q,call,buy,status,seats,cost,store,bill,teams,init,tick:ms=>t.mock.timers.tick(ms)};
}
test('discounted invoice; frozen FX, new renewal after current term only; duplicate confirmation has no effect',t=>{
 const {buy,call,status,cost,q,tick}=fixture(t);const first=buy('pro',250);assert.equal(call().cap,1e9);assert.equal(q().pct,10);
 cost.save({...config,share:20});status(first.id,'CONFIRMED');assert.equal(q().pct,10);
 tick(DAY);buy('pro',500);assert.equal(q().pct,10);tick(29*DAY);assert.equal(q().pct,0);assert.equal(call('renew').cap,1e9);
});
test('switching plans does not reproduce the original budget, chargeback removes only the affected window',t=>{
 const {buy,call,status,cost,q,tick}=fixture(t);const old=buy('pro',250);call();tick(2*DAY);const next=buy('max',1000);
 assert.equal(q().pct,10);status(old.id,'CHARGEBACKED');assert.equal(q().pct,0);assert.equal(call('next').cap,4e9);
 status(next.id,'CHARGEBACKED');assert.equal(q().pct,0);assert.equal(cost.history('a').length,2);assert.equal(cost.report().day,0.1);
});
test('shared seats: one top-up, immutable history, refund and duplicate chargeback',t=>{
 const {teams,store,seats,call,q,cost,status,tick}=fixture(t);seats(3,1);const team=store.db.prepare("SELECT code FROM teams WHERE owner=?").get("a");teams.join(store.users.get('b'),team.code);
 const first=call('order','b');assert.equal(first.cap,4200000000);assert.equal(q().shared,true);assert.equal(q().pct,q('b').pct);
 const original=q().pct;tick(DAY);const extra=seats(4,0);assert.equal(extra.team.ms,0);assert.ok(extra.amount>0);
 assert.ok(q().pct<original);assert.equal(cost.history('b')[0].pct,original);assert.equal(cost.history('a').length,0);
 status(extra.id,'CHARGEBACKED');status(extra.id,'CHARGEBACKED');assert.equal(q().pct,original);
});
test('team seat surcharge plus renewal: the sum of both periods equals payments, with no duplicate grant',t=>{
 const {seats,call,q,tick}=fixture(t);const first=seats(3,1);tick(15*DAY);const next=seats(4,1);const current=call();
 assert.equal(current.cap,(first.amount+next.team.prorate)*4000000);tick(15*DAY);assert.equal(q().pct,0);const renewal=call('next');
 assert.equal(renewal.cap+current.cap,(first.amount+next.amount)*4000000);
});
test('first live cutover grants remaining time only, never reissues after settings change; legacy packs unaffected',t=>{
 const {store,init,call,cost,q,tick}=fixture(t,(s,b)=>{const now=Date.now();s.users.put({...s.users.get('a'),plan:'pro',until:now+15*DAY,resetBal:2,msgPacks:[{id:'p',left:9,until:now+10*DAY}]});
 s.payments.put({id:'before',uid:'a',plan:'pro',days:30,amount:250,paid:now-15*DAY,created:now-15*DAY,applied:true,status:'CONFIRMED'});
 b.ent.ins({uid:'a',src:'before',kind:'plan',plan:'pro',starts:now-15*DAY,ends:now+15*DAY});},true);
 assert.equal(call().cap,500000000);assert.equal(q().pct,20);tick(DAY);cost.save({...config,fx:200});init();assert.equal(q().pct,20);
 assert.equal(store.users.get('a').resetBal,2);assert.equal(store.users.get('a').msgPacks[0].left,9);
});
test('partial task: only first successful charge retained; provider expense recorded in full',t=>{
 const {call,cost,q}=fixture(t);call();call();cost.refund('task',true);cost.refund('task',true);assert.equal(q().pct,20);assert.equal(cost.report().day,0.2);assert.deepEqual(cost.receipt('task').quotaParts,[20]);
});
test('OpenRouter accounting: do not substitute upstream price; BYOK, ambiguous cache writes and partial counters require review',t=>{
 const {cost}=fixture(t);const {price}=require('../provider-cost');const rate={source:'both',input:2,output:4,cached:1};
 const usage={cost:0.95,cost_details:{upstream_inference_cost:19},prompt_tokens:194,completion_tokens:2};assert.equal(price(usage,rate).n,950000000);
 assert.equal(price({...usage,is_byok:true},rate),null);assert.equal(price({...usage,cost:undefined,prompt_tokens_details:{cache_write_tokens:100}},rate),null);
 const ticket=cost.open('a',model,'stream');cost.observe(ticket,{type:'message_start',message:{usage:{input_tokens:50,output_tokens:1}}});cost.settle(ticket,true,true);assert.equal(cost.report().review.length,1);
});
test('tools: one price per image/search, provider wins over fixed, errors hold until reconciliation',async t=>{
 const {cost,q,store}=fixture(t),ch={uid:'a',task:'job'};
 let calls=0;
 await assert.rejects(cost.tool(ch,'image',()=>calls++),/стоимость/);assert.equal(calls,0);
 cost.save({...config,search:0.02,image:0.12});
 await cost.tool(ch,'search',async()=>['res']);
 await cost.tool(ch,'image',async()=>({providerUsage:{cost:0.05}}));
 await cost.tool(ch,'image',async()=>({}));assert.equal(q().pct,38);
 await assert.rejects(cost.tool(ch,'search',async()=>{throw Error('offline')}),/offline/);
 assert.equal(q().held,4);const a=cost.report().review[0];assert.equal(a.refund,1);
 cost.resolve(a.id,0.01,false);assert.equal(q().held,0);assert.equal(q().pct,38);assert.equal(cost.report().day,0.2);
 store.kv.set('settings',{image:{apiKey:'changed'},provider:'new'});
 assert.deepEqual(cost.report().staleTools.sort(),['image','search']);
 for(const tool of ['image','search'])await assert.rejects(cost.tool(ch,tool,()=>calls++),/стоимость/);
 assert.equal(calls,0);assert.equal(JSON.stringify(cost.report()).includes('changed'),false);
});
test('preflight: pending invoices block; review code binds current balances; stale rates do not authorize a call',t=>{
 const {store,cost}=fixture(t),audit=require('../cost-preflight');
 const update=n=>store.users.put({...store.users.get('a'),resetBal:n});
 update(1);const prior=audit(store.db).reviewCode;assert.ok(prior);update(2);
 assert.throws(()=>audit.check(store.db,Date.now(),prior),/PREMIER_COST_REVIEW/);
 const current=audit(store.db).reviewCode;assert.notEqual(prior,current);audit.check(store.db,Date.now(),current);
 store.payments.put({id:'waiting',uid:'a',status:'PENDING',plan:'reset',amount:99,created:Date.now()});
 assert.throws(()=>audit.check(store.db,Date.now(),current),/pending_invoices/);
 const changed={...model,modelId:'replacement'};store.kv.set('models',[changed]);assert.ok(audit(store.db).blockers.includes('model_rates'));
 assert.throws(()=>cost.open('a',changed,'id'),/стоимость/);
});
test('midnight: pending reservations still bind global cap; settlement keeps original window',t=>{
 const {cost,tick,q}=fixture(t);cost.save({...config,day:0.3});const ticket=cost.open('a',model,'yesterday');tick(DAY);
 assert.equal(q().left,100);assert.throws(()=>cost.open('a',model,'today'),/общий лимит/);
 cost.observe(ticket,{usage:{cost:0.12}});cost.settle(ticket);assert.equal(q().pct,0);assert.equal(cost.report().day,0);
 assert.equal(cost.report().month,0.12);assert.ok(cost.open('a',model,'allowed'));
});
test('refusal to reserve next step does not erase previous delivered work or launch another request',t=>{
 const {q,cost,bill,store,call}=fixture(t);call();call();call();call();
 assert.throws(()=>cost.open('a',model,'task'),/резерва/);
 const u=store.users.get('a'); const result=bill.settle(u,{ok:true,meter:true,task:'task'},{outcome:'budget_limit',delivered:{actions:2}});
 assert.equal(result.keep,'all');assert.equal(q().pct,80);assert.equal(q().held,0);assert.equal(cost.report().recent.length,4);
});
test('ignore provisional usage if the final event omits price; prefer the final trailer',t=>{
 const {cost,q}=fixture(t);
 for(const priced of [false,true]){
  const e=cost.open('a',model,'step'+priced);cost.observe(e,{choices:[{delta:{content:'ok'}}],usage:{cost:0}});
  cost.observe(e,{choices:[{finish_reason:'stop'}]});if(priced)cost.observe(e,{choices:[],usage:{cost:0.1}});cost.settle(e);
 }
 assert.equal(q().held,40);assert.equal(q().pct,20);assert.equal(cost.report().review.length,1);
});
