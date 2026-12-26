'use strict';
const test=require('node:test'), assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs');
const {seed,copyApp,rm,startServer}=require('../test/helpers');
const {money,price,validate}=require('../provider-cost');
const config={fx:100,share:40,free:1,day:25,month:100,image:null,search:null,rates:[{id:'m',source:'both',max:0.6,cap:2048,input:2,output:12,cached:0.2}]};
test('fixed point, reject malformed money, preserve explicit zero',()=>{
 for(const x of [null,undefined,true,'',{},-1,NaN,'NaN','-1','1e55'])assert.equal(money(x),null);
 assert.equal(money('0.100'),1e8);assert.equal(money(1e-8),10);assert.equal(money(0),0);assert.equal(money('0.00000000001'),1);
 assert.deepEqual(price({cost:0},config.rates[0]),{n:0,source:'usage.cost'});
});
test('tokens: cached subset, reasoning not added twice, no guessed counters',()=>{
 const r=config.rates[0];assert.equal(price({prompt_tokens:1000,completion_tokens:100,prompt_tokens_details:{cached_tokens:500},completion_tokens_details:{reasoning_tokens:99}},r).n,2300000);
 assert.equal(price({input_tokens:500,output_tokens:100,cache_read_input_tokens:500},r,true).n,2300000);
 assert.equal(price({prompt_tokens:1},r),null);assert.equal(price({input_tokens:1,output_tokens:1,cache_creation_input_tokens:5},r,true),null);
 assert.equal(price({prompt_tokens:1000,completion_tokens:100,cost:'0.1'},r).n,100000000);
});
test('settings: reject missing rates, duplicate keys and inverted ceilings',()=>{
 assert.throws(()=>validate({...config,fx:0}));assert.throws(()=>validate({...config,day:111}));assert.throws(()=>validate({...config,rates:config.rates.concat(config.rates)}));assert.throws(()=>validate({...config,rates:[{...config.rates[0],input:null}]}));
});
async function setup(t,mode='live'){
 const root=copyApp(),seen=[];let s,admin,i=0;
 const fake=http.createServer(async(req,r)=>{
  let raw='';for await(const c of req)raw+=c;const b=JSON.parse(raw);seen.push(b);const last=b.messages?.at(-1)?.content||'';
  if(last==='slow')await new Promise(ok=>setTimeout(ok,350));
  if(last==='reject'){r.writeHead(401);return r.end('{}');}
  if(last==='fallback'&&b.reasoning_effort){r.writeHead(422);return r.end('unsupported reasoning_effort');}
  r.writeHead(200,{'Content-Type':'text/event-stream'});
  const usage=last==='missing'?undefined:last==='tokens'?{prompt_tokens:1000,completion_tokens:100}:{cost:last==='over'?0.77:0.1};
  const send=j=>r.write('data: '+JSON.stringify(j)+'\n\n');
  if(last==='provisional'){
   send({id:'partial-id',choices:[{index:0,delta:{content:'Partial response'}}],usage:{cost:0,prompt_tokens:120,completion_tokens:1}});
   return r.end();
  }
  send({id:'reply-'+seen.length,choices:[{index:0,delta:{content:last==='empty'?'':'Test provider response'},finish_reason:'stop'}]});
  send({choices:[],usage});r.end('data: [DONE]\n\n');
 });
 t.after(async()=>{fake.closeAllConnections();fake.close();await s?.stop();rm(root);});await new Promise(ok=>fake.listen(0,'127.0.0.1',ok));
 const m={id:'m',name:'Mock',modelId:'sample',baseUrl:`http://127.0.0.1:${fake.address().port}`,apiKey:'dummy',think:'effort',plans:['free','pro'],weight:873,modelTier:'advanced'};
 fs.writeFileSync(root+'/data/models.json',JSON.stringify([m]));fs.writeFileSync(root+'/data/settings.json',JSON.stringify({browser:false,selfcheck:false}));
 seed(root,{users:[{id:'a',login:'anna'},{id:'b',login:'ben',plan:'pro',until:Date.now()+30*86400000}],sessions:{one:'a',two:'b'}});
 const start=async(stage=mode,review)=>{s=await startVerified(root,p=>({PREMIER_COST_MODE:stage,PROBE_MODELS:'off',PREMIER_COST_REVIEW:review,CLOUD_RUNNER:'off',PUBLIC_URL:'http://127.0.0.1:'+p,API_BASE_URL:'http://127.0.0.1:'+p}));
  const login=await s.req('POST','/api/admin/login',{body:{password:'Test-Admin-Pass-2026'}});
  admin=(body)=>s.req(body?'POST':'GET','/api/admin/cost',{headers:{Authorization:'Bearer '+login.json.token},body});};
 await start('shadow');const save=async (c=config)=>{const a=await admin({action:'save',config:c});assert.equal(a.status,200,a.text)};await save();
 if(mode==='live'){
  await s.stop();const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(root+'/data/premier.db',{readOnly:true});
  const audit=require('../cost-preflight')(db);db.close();assert.equal(audit.manualOrUnmatchedPeriods,1);
  await start(mode,audit.reviewCode);
 }
 const body=msg=>({mid:'budget'+(++i),model:'m',effort:'high',messages:[{role:'user',content:msg}]});
 const chat=(msg,token='one')=>s.req('POST','/api/chat',{token,body:body(msg)});
 const quota=async(token='one')=>{const r=await s.req('GET','/api/billing',{token});assert.equal(r.status,200,r.text);return r.json.quota};
 return {seen,chat,quota,save,root,admin:b=>admin(b),report:async()=> (await admin()).json,req:(...a)=>s.req(...a),restart:async()=>{await s.stop();await start()}};
}
test('HTTP: chat uses provider cost, not model weight; per-plan percentage, safe public fields',async t=>{
 const a=await setup(t);const v=await a.req('GET','/api/models',{token:'one'});assert.equal(v.json[0].modelTier,undefined);
 const r=await a.chat('hello');assert.match(r.text,/Test provider response/);assert.match(r.text,/"quotaParts":\[10\]/);assert.match(r.text,/"quotaPending":false/);assert.equal(a.seen[0].max_tokens,2048);assert.equal(a.seen[0].stream_options.include_usage,true);
 assert.equal((await a.quota()).pct,10);assert.equal((await a.quota('two')).pct,0);
 const b=await a.chat('hello','two');assert.match(b.text,/Test provider response/);assert.equal((await a.quota('two')).pct,6.4103);
 const h=await a.req('GET','/api/billing/history',{token:'one'});assert.equal(h.json.items.length,1);assert.equal(h.json.items[0].pct,10);assert.doesNotMatch(h.text,/provider_id|actual|charged|hold|cap/);
 assert.notEqual((await a.req('GET','/api/admin/cost',{token:'one'})).status,200);
});
test('concurrent attempts cannot spend the same reserve; approval after restart is idempotent',async t=>{
 const a=await setup(t);await Promise.all([a.chat('slow'),a.chat('slow')]);assert.equal(a.seen.length,1);assert.equal((await a.quota()).pct,10);
 assert.match((await a.chat('missing')).text,/"quotaPending":true/);assert.equal((await a.quota()).held,60);await a.restart();assert.equal((await a.quota()).held,60);
 const x=(await a.report()).review[0];assert.ok(x.provider_id);const resolve={action:'resolve',id:x.id,usd:'0.123456'};
 assert.equal((await a.admin(resolve)).status,200);assert.equal((await a.admin(resolve)).status,400);assert.equal((await a.quota()).pct,22.3456);assert.equal((await a.quota()).held,0);
});
test('HTTP: provider rejection, effort retry, missing direct prices and failed output',async t=>{
 const a=await setup(t);await a.chat('reject');assert.equal((await a.quota()).left,100);await a.chat('fallback');assert.equal((await a.quota()).pct,10);await a.chat('tokens');assert.equal((await a.quota()).pct,10.32);
 await a.chat('empty');const x=(await a.report()).recent[0];assert.equal(x.actual,100000000);assert.equal(x.charged,0);
});
test('global ceiling, overrun pause, explicit resume; no silent free work',async t=>{
 const a=await setup(t);await a.save({...config,day:0.55});await a.chat('hi');assert.equal(a.seen.length,0);
 await a.save();await a.chat('over');assert.equal((await a.quota()).pct,60);assert.ok((await a.report()).stop);await a.chat('hi','two');assert.equal(a.seen.length,1);
 await a.admin({action:'resume'});await a.chat('hi','two');assert.equal(a.seen.length,2);
});
test('API and chat share the same reserve and actual costs',async t=>{
 const a=await setup(t);const k=await a.req('POST','/api/dev/keys',{token:'one',body:{name:'example'}});assert.equal(k.status,201);
 const send=msg=>a.req('POST','/v1/chat/completions',{headers:{Authorization:'Bearer '+k.json.key},body:{model:'m',messages:[{role:'user',content:msg}]}});
 const r=await send('hello');assert.equal(r.status,200,r.text);assert.equal((await a.quota()).pct,10);
 await Promise.all([send('slow'),a.chat('slow')]);assert.equal(a.seen.length,2);assert.equal((await a.quota()).pct,20);
});
test('shadow: provider measurements do not replace old quota',async t=>{
 const a=await setup(t,'shadow');await a.chat('hello','two');assert.equal((await a.quota('two')).metered,undefined);assert.equal((await a.report()).mode,'shadow');
});
test('live API streaming: price in last chunk, no internal cost or routing override, cap enforced',async t=>{
 const a=await setup(t);const k=await a.req('POST','/api/dev/keys',{token:'one',body:{name:'stream'}});
 const headers={Authorization:'Bearer '+k.json.key};
 const r=await a.req('POST','/v1/chat/completions',{headers,body:{stream:true,stream_options:{include_usage:true},model:'m',messages:[{role:'user',content:'hello'}],plugins:[{id:'extra'}],n:1,models:['other'],max_tokens:99999}});
 assert.equal(r.status,200,r.text);assert.match(r.text,/Test provider response/);assert.doesNotMatch(r.text,/"cost"|cost_details|is_byok/);
 assert.equal(a.seen[0].max_tokens,2048);for(const field of ['n','plugins','models'])assert.equal(a.seen[0][field],undefined);
 assert.equal((await a.quota()).pct,10);assert.equal((await a.report()).recent[0].actual,100000000);
});
test('chat and API: interrupted provisional zero is not a final price',async t=>{
 const a=await setup(t);await a.chat('provisional');assert.equal((await a.quota()).held,60);
 const key=await a.req('POST','/api/dev/keys',{token:'two',body:{name:'cut'}});
 await a.req('POST','/v1/chat/completions',{headers:{Authorization:'Bearer '+key.json.key},body:{stream:true,model:'m',messages:[{role:'user',content:'provisional'}]}});
 const rows=(await a.report()).review;assert.equal(rows.length,2);assert.deepEqual(rows.map(x=>x.kind).sort(),['api','chat']);
 for(const x of rows){assert.equal(x.provider_id,'partial-id');assert.equal(x.hold,6e8);}
});

function startVerified(dir,opts={}){return startServer(dir,port=>({...typeof opts==='function'?opts(port):opts,NODE_OPTIONS:'--require="'+require.resolve('../tests/fixtures/verified-telegram.cjs')+'"'}));}
