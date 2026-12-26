'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http');
const {profile,limits,settings,reader}=require('../model-card');
const {copyApp,seed,rm,startServer}=require('../test/helpers');
test('provider: total, input and completion tokens are different quantities',()=>{
  assert.deepEqual(limits({context_window:131072,outputTokenLimit:'8192'}),{context:131072,input:null,output:8192});
  assert.deepEqual(limits({inputTokenLimit:1000000,max_output_tokens:4096}),{context:null,input:1000000,output:4096});
  assert.deepEqual(limits({context_length:999999,top_provider:{context_length:120000,max_completion_tokens:16384}}),{context:120000,input:null,output:16384});
  assert.deepEqual(limits({context_length:'128k',inputTokenLimit:true,outputTokenLimit:-60,max_tokens:99999}),{context:null,input:null,output:null});
});
test('editorial metadata: whitelist, rating range, canonical order and allowed default',()=>{
  assert.equal(profile({levels:[]}),null);assert.equal(profile({intelligence:11}),null);assert.equal(profile({speed:1.2}),null);
  assert.equal(profile({levels:['low'],defaultLevel:'medium'}),null);
  assert.deepEqual(settings({think:'effort',card:{levels:['high','low','low'],context:1,apiKey:'private'}}),{card:{},efforts:['low','high'],effortDefault:'low'});
  assert.deepEqual(settings({card:{levels:['high']}}).efforts,['high']);
});
async function provider(t) {
  const state={calls:0,seen:[]};
  const api=http.createServer(async(req,res)=>{
    if(req.url==='/v1/models'){
      state.calls++;const secret=req.headers.authorization;
      if(secret==='Bearer offline'){res.writeHead(503);return res.end('private');}
      if(secret==='Bearer broken')return res.end('{oops');
      const n=secret==='Bearer alpha'?131072:32768;
      return res.end(JSON.stringify({data:[{id:'secret-model',context_length:n,top_provider:{max_completion_tokens:2048},apiKey:'should stay private'},{id:'lite',inputTokenLimit:'64000'}, {id:'unknown'}, {id:'dupe',context_length:11},{id:'dupe',context_length:22}]}));
    }
    let body=''; for await(const part of req)body+=part;
    if(body && JSON.parse(body).stream)state.seen.push(JSON.parse(body).reasoning_effort);
    res.writeHead(200,{'Content-Type':'text/event-stream'});res.end('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  });
  await new Promise(resolve=>api.listen(0,'127.0.0.1',resolve));
  t.after(()=>{api.closeAllConnections();api.close();});state.baseUrl=`http://127.0.0.1:${api.address().port}/v1`;return state;
}
test('public catalog: no empty Authorization header, no fabricated batch model limits',async t=>{
  const server=http.createServer((req,res)=>{
    const rows=req.headers.authorization === undefined ? [{id:'demo:batch',context_length:81920,max_output_tokens:38000}] : [];
    res.end(JSON.stringify({data:rows}));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  const get=reader(()=>`http://127.0.0.1:${server.address().port}/models`);
  const row=await get({modelId:'demo:batch',apiKey:''});
  assert.equal(row.context,81920);assert.equal(row.output,38000);
  assert.equal((await get({modelId:'demo',apiKey:''})).state,'unknown');
  assert.equal((await get({modelId:'demo:batch',apiKey:'other'})).state,'unknown');
});
test('provider: cache by endpoint and key, TTL, exact ID, no guessed data on failures',async t=>{
  const s=await provider(t);let now=0;const get=reader(b=>b+'/models',()=>now);
  const read=(id,apiKey='alpha')=>get({baseUrl:s.baseUrl,modelId:id,apiKey});
  const all=await Promise.all(['secret-model','lite','unknown','missing','dupe'].map(x=>read(x)));
  assert.equal(s.calls,1);assert.equal(all[0].context,131072);assert.equal(all[1].input,64000);assert.equal(all[1].context,null);
  for(const x of all.slice(2))assert.equal(x.state,'unknown');
  assert.equal((await read('secret-model','beta')).context,32768);
  assert.equal((await read('secret-model','broken')).state,'unavailable');
  assert.equal((await read('secret-model','offline')).state,'unavailable');
  assert.equal(s.calls,4);now+=3600001;await read('unknown');assert.equal(s.calls,5);
});
test('admin → model card → /models/limits → validated chat effort and fallback to configured default',async t=>{
  const root=copyApp();seed(root,{users:[{id:'a',login:'anna',plan:'pro',until:Date.now()+1e9}],sessions:{one:'a'}});
  const p=await provider(t),s=await startServer(root,{CLOUD_RUNNER:'off'});t.after(async()=>{await s.stop();rm(root);});
  const login=await s.req('POST','/api/admin/login',{body:{password:'Test-Admin-Pass-2026'}});
  const admin=(method,suffix,body)=>s.req(method,'/api/admin/models'+suffix,{headers:{Authorization:'Bearer '+login.json.token},body});
  const model=await admin('POST','',{name:'Public',modelId:'secret-model',baseUrl:p.baseUrl,apiKey:'alpha',think:'effort',card:{developer:'Labs',descriptionEn:'Demo',speed:9,levels:['high','low'],defaultLevel:'high',context:1}});
  assert.equal(model.status,200);const id=model.json.id;
  const models=await s.req('GET','/api/models',{token:'one'});assert.equal(p.calls,0);
  assert.deepEqual(models.json[0].card,{developer:'Labs',descriptionEn:'Demo',speed:9});assert.deepEqual(models.json[0].efforts,['low','high']);
  const url='/api/models/limits?id='+id;assert.equal((await s.req('GET',url)).status,401);
  const info=await s.req('GET',url,{token:'one'});assert.equal(info.json.context,131072);assert.equal(info.json.output,2048);
  assert.doesNotMatch(info.text+models.text,/secret-model|alpha|private|apiKey|baseUrl/);
  assert.equal((await admin('PATCH','/'+id,{card:{levels:['low'],defaultLevel:'high'}})).status,400);
  let i=0;const chat=effort=>s.req('POST','/api/chat',{token:'one',body:{mid:'picker'+(++i),model:id,effort,messages:[{role:'user',content:'Привет'}]}});
  assert.equal((await chat('medium')).status,400);assert.equal((await chat()).status,200);assert.equal((await chat('low')).status,200);assert.deepEqual(p.seen,['high','low']);
  const patch=await admin('PATCH','/'+id,{card:{levels:['low'],defaultLevel:'low'},modelId:'lite'});assert.equal(patch.status,200);
  assert.equal((await chat('high')).status,400);const input=await s.req('GET',url,{token:'one'});assert.equal(input.json.input,64000);assert.equal(input.json.context,null);
});
