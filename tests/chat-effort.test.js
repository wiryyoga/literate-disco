'use strict';
const test=require('node:test'), assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs');
const {seed,copyApp,rm,startServer}=require('../test/helpers');
const reasoning=require('../reasoning');
test('effort: levels and other protocols',()=>{
 for(const e of ['none','minimal','low','medium','high','xhigh']) assert.deepEqual(reasoning.params({think:'effort'},8192,e),{reasoning_effort:e});
 assert.deepEqual(reasoning.params({},8192,'high'),{reasoning_effort:'high'});
 assert.deepEqual(reasoning.params({},8192),{});
 for(const think of ['thinking','reasoning']) {
   const amounts=['minimal','low','medium','high','xhigh'].map(e=>{const x=reasoning.params({think},8192,e);return x.reasoning?.max_tokens??x.thinking.budget_tokens;});
   assert.ok(amounts.every((n,i)=>n>=1024&&n<=7168&&(!i||amounts[i-1]<n)));
   assert.deepEqual(reasoning.params({think},1400,'high'),{});
 }
 assert.deepEqual(reasoning.params({think:'thinking'},8192,'none'),{thinking:{type:'disabled'}});
});
test('chat: model capabilities, validation, provider payload and isolated fallback',async t=>{
 const root=copyApp(),seen=[];let s,i=0;
 const mock=http.createServer(async(req,res)=>{
  let raw='';for await(const c of req)raw+=c;
  const b=JSON.parse(raw);
  if(!b.stream)return res.end(JSON.stringify({choices:[{message:{content:'ok'}}]}));
  seen.push(b.reasoning_effort);
  if(b.reasoning_effort==='xhigh'){res.writeHead(422);return res.end('unsupported reasoning_effort');}
  res.writeHead(200,{'Content-Type':'text/event-stream'});
  res.end('data: '+JSON.stringify({choices:[{delta:{content:'done'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
 });
 t.after(async()=>{mock.closeAllConnections();mock.close();await s?.stop();rm(root);});
 await new Promise(ok=>mock.listen(0,'127.0.0.1',ok));
 const m={id:'m',name:'Mock',modelId:'mock',baseUrl:`http://127.0.0.1:${mock.address().port}`,apiKey:'dummy',think:'effort'};
 fs.writeFileSync(root+'/data/models.json',JSON.stringify([m,{...m,id:'plain',think:''}]));
 fs.writeFileSync(root+'/data/settings.json',JSON.stringify({browser:false,selfcheck:false}));
 seed(root,{users:[{id:'a',login:'anna',plan:'pro',until:Date.now()+1e9}],sessions:{one:'a'}});
 s=await startServer(root,{CLOUD_RUNNER:'off'});
 const models=(await s.req('GET','/api/models',{token:'one'})).json;
 assert.deepEqual(models.find(x=>x.id==='m').efforts,reasoning.EFFORTS);
 assert.deepEqual(models.find(x=>x.id==='plain').efforts,reasoning.EFFORTS);
 const chat=(effort,model='m')=>s.req('POST','/api/chat',{token:'one',body:{mid:'effort'+(++i),model,effort,messages:[{role:'user',content:'Привет'}]}});
 for(const bad of ['other',null,['high']])assert.equal((await chat(bad)).status,400);
 assert.equal(seen.length,0);assert.equal((await chat('high','plain')).status,200);assert.match((await chat('xhigh','plain')).text,/effortFallback/);assert.equal((await chat('auto','plain')).status,200);assert.deepEqual(seen.splice(0),['high','xhigh',undefined,undefined]);
 for(const e of ['high','xhigh',undefined,'none']){
  const r=await chat(e);assert.equal(r.status,200,r.text.slice(0,200));assert.match(r.text,/done/);assert.equal(r.text.includes('effortFallback'),e==='xhigh');
 }
 assert.deepEqual(seen,['high','xhigh',undefined,'medium','none']);
});
