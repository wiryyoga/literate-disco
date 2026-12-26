'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), vm=require('node:vm'), http=require('node:http');
const {singleFlight,searchGate}=require('../tool-health');
const {copyApp,rm,startServer,seed}=require('../test/helpers');
for(const provider of ['off','other','brave','serper','tavily']) test('unconfigured '+provider,async()=>{
  const gate=searchGate();let calls=0;
  await assert.rejects(gate.run({provider,key:'  '},()=>++calls));assert.equal(calls,0);
});
test('provider cooldown expires and never shares search results',async()=>{
  let at=0,n=0;const gate=searchGate(()=>at),cfg={provider:'bing'};
  await assert.rejects(gate.run(cfg,()=>{throw Error('Bing 503')}));
  await assert.rejects(gate.run(cfg,()=>++n));assert.equal(n,0);
  assert.ok(gate.available({provider:'duckduckgo'}));at=15000;
  assert.deepEqual(await Promise.all([gate.run(cfg,()=>++n),gate.run(cfg,()=>++n)]),[1,2]);
});
test('bad query does not disable search; changed configuration can retry',async()=>{
  const gate=searchGate(),cfg={provider:'brave',key:'test-a'};
  for(const code of [400,429]) {
    await assert.rejects(gate.run(cfg,()=>{throw Error('Brave '+code)}));
    assert.equal(gate.available(cfg),code===400);
  }
  assert.ok(gate.available({...cfg,key:'test-b'}));
});
test('failed parallel probe releases lock',async()=>{
  let calls=0;const probe=singleFlight(()=>{if(!calls++)throw Error('offline');return true});
  const results=await Promise.allSettled([probe(),probe(),probe()]);
  assert.ok(results.every(x=>x.status==='rejected'));assert.equal(calls,1);assert.equal(await probe(),true);
});
test('Docker and Python: shared failure, recovery without starting a container',async t=>{
  const dir=copyApp(),log=dir+'/log',saved={...process.env};let time=100000;
  t.mock.method(Date,'now',()=>time);
  t.after(()=>{for(const k of ['PATH','CODE_RUNNER','CLOUD_RUNNER'])if(saved[k]==null)delete process.env[k];else process.env[k]=saved[k];rm(dir)});
  fs.writeFileSync(dir+'/docker',`#!/bin/sh\necho "$1" >> "${log}"\ntest -f "${dir}/ready" && echo sha256:test\n`,{mode:0o755});
  Object.assign(process.env,{PATH:dir+':'+saved.PATH,CODE_RUNNER:'docker',CLOUD_RUNNER:'docker'});
  const cloud=require(dir+'/cloud'),python=require(dir+'/code');
  async function check(expected,count){
    const results=await Promise.all(Array.from({length:20},(_,i)=>(i%2?cloud:python).check()));
    assert.ok(results.every(x=>x.ok===expected));assert.equal(cloud.ready(),expected);
    const calls=fs.readFileSync(log,'utf8').trim().split('\n');assert.equal(calls.filter(x=>x==='image').length,count);
    assert.ok(calls.every(x=>['image','info'].includes(x)));
  }
  await check(false,2);fs.writeFileSync(dir+'/ready','');await check(false,2);
  time+=5001;await check(true,5);assert.equal(cloud.awake('test'),false);
  fs.unlinkSync(dir+'/ready');time+=15001;await check(false,7);
});
test('RU/EN client: stale Docker status can refresh; respects off, PC and quota',()=>{
  for(const lang of ['ru','en']){
    const ctx={document:{documentElement:{lang}},CFG:{search:true},S:{cloudMode:'auto'},AG:{on:true,mode:'cloud'},CL:{st:{mode:'docker',quotaMB:500}},clOk:()=>false};
    const modes=vm.runInNewContext(fs.readFileSync(require.resolve('../public/js/tool-modes'),'utf8')+'\ntoolModes',ctx);
    assert.equal(modes.request().cloudMode,'auto');ctx.AG.mode='pc';assert.equal(modes.request().cloudMode,'off');ctx.AG.mode='cloud';ctx.S.cloudMode='off';assert.equal(modes.request().cloudMode,'off');ctx.S.cloudMode='on';ctx.CL.st.quotaMB=0;assert.equal(modes.request().cloudMode,'off');
  }
});
test('HTTP: missing Python, unconfigured search and disconnected PC are not offered',async t=>{
  const dir=copyApp(),calls=[];let server;
  const mock=http.createServer(async(req,res)=>{
    let data='';for await(const chunk of req)data+=chunk;const body=JSON.parse(data);
    if(!body.stream)return res.end(JSON.stringify({choices:[{message:{content:'OK'}}]}));
    calls.push(body);res.writeHead(200,{'Content-Type':'text/event-stream'});
    res.end('data: '+JSON.stringify({choices:[{delta:{content:'OK'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
  });
  await new Promise(ok=>mock.listen(0,'127.0.0.1',ok));
  t.after(async()=>{await server?.stop();mock.closeAllConnections();mock.close();rm(dir)});
  fs.writeFileSync(dir+'/data/models.json',JSON.stringify([{id:'m',name:'Mock',modelId:'mock',baseUrl:`http://127.0.0.1:${mock.address().port}`,apiKey:'dummy'}]));
  fs.writeFileSync(dir+'/data/settings.json',JSON.stringify({provider:'brave',key:'',code:true,browser:false,selfcheck:false}));
  seed(dir,{users:[{id:'a',login:'anna',plan:'pro',until:Date.now()+1e10}],sessions:{one:'a'}});
  server=await startServer(dir,{CODE_RUNNER:'local',PYTHON:dir+'/missing-python',CLOUD_RUNNER:'local'});
  const r=await server.req('POST','/api/chat',{token:'one',body:{mid:'health55',model:'m',webMode:'on',agent:true,cloudMode:'on',messages:[{role:'user',content:'Run tests'}]}});
  assert.equal(r.status,200);assert.equal(calls.length,1);
  const names=(calls[0].tools||[]).map(x=>x.function.name);
  for(const name of ['web_search','fetch_page','run_python','computer_run'])assert.ok(!names.includes(name),name);
  for(const text of ['помощник отключён','run_python','поиск в интернете'])assert.ok(calls[0].messages[0].content.includes(text),text);
  assert.ok(!fs.existsSync(dir+'/data/cloud/a'));
});
