'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'),http=require('node:http');
const {seed,copyApp,rm,startServer}=require('../test/helpers');
const py='run_python', write='computer_write';
async function setup(t,{plan='pro',used=0,runner='local',parallel=false,expired=false}={}) {
  const root=copyApp(), seen=[], pending=[]; let s,store,i=0;
  const mock=http.createServer(async(req,res)=>{
    let raw='';for await(const c of req)raw+=c;
    const b=JSON.parse(raw);
    if(!b.stream)return res.end(JSON.stringify({choices:[{message:{content:'ok'}}]}));
    const first=!b.messages.some(m=>m.role==='tool');
    const respond=()=>{
      const delta=first&&api.tool?{tool_calls:[{index:0,id:'call1',function:{name:api.tool,arguments:JSON.stringify(api.tool===py?{code:'print(12345)'}:{path:'allowed.txt',content:'ok'})}}]}:{content:'end'};
      res.writeHead(200,{'Content-Type':'text/event-stream'});
      res.end('data: '+JSON.stringify({choices:[{delta,finish_reason:delta.tool_calls?'tool_calls':'stop'}]})+'\n\ndata: [DONE]\n\n');
    };
    if(first){
      seen.push((b.tools||[]).map(x=>x.function.name));api.before?.();
      if(parallel&&seen.length<=2){pending.push(respond);if(pending.length===2)pending.forEach(f=>f());return;}
    }
    respond();
  });
  t.after(async()=>{mock.closeAllConnections();mock.close();await s?.stop();store?.db.close();rm(root);});
  await new Promise(ok=>mock.listen(0,'127.0.0.1',ok));
  fs.writeFileSync(root+'/data/models.json',JSON.stringify([{id:'m',name:'Mock',modelId:'mock',baseUrl:`http://127.0.0.1:${mock.address().port}`,apiKey:'dummy'}]));
  fs.writeFileSync(root+'/data/settings.json',JSON.stringify({browser:false,selfcheck:false,code:true}));
  seed(root,{users:[{id:'a',login:'anna',plan,until:Date.now()+(expired?-1000:1e9)}],sessions:{one:'a'}});
  store=require(root+'/db');
  const date=new Date(Date.now()+10800000).toISOString().slice(0,10);
  store.kv.set('usage:'+date,{a:{c:used,m:0,i:0,s:0}});
  const api={seen,root,store,async chat(opts={}){
    const r=await s.req('POST','/api/chat',{token:'one',body:{mid:'limit'+(++i),model:'m',messages:[{role:'user',content:'Проверь данные'}],code:true,cloudMode:'on',...opts}});
    assert.equal(r.status,200,r.text.slice(0,180));return r.text.split('\n').filter(Boolean).map(x=>JSON.parse(x));
  },async usage(){return (await s.req('GET','/api/billing',{token:'one'})).json.used.c;}};
  s=await startServer(root,{CLOUD_RUNNER:'local',CODE_RUNNER:runner});return api;
}
for(const [plan,expired,allowed] of [['free',false,false],['pro',true,false],['pro',false,true]])test(`cloud ${plan} expired=${expired}`,{timeout:15000},async t=>{
  const a=await setup(t,{plan,expired});a.tool=write;await a.chat();
  assert.equal(a.seen[0].includes(write),allowed);
  assert.equal(fs.existsSync(a.root+'/data/cloud/a/allowed.txt'),allowed);
});
test('current plan is read again before cloud write',async t=>{
  const a=await setup(t);a.tool=write;a.before=()=>a.store.users.update('a',u=>{u.until=1;});await a.chat();
  assert.ok(a.seen[0].includes(write));assert.ok(!fs.existsSync(a.root+'/data/cloud/a/allowed.txt'));
});
for(const [label,config,opts] of [['daily limit',{plan:'free',used:3},{}],['disabled runner',{runner:'off'},{}],['manual off',{}, {code:false}]])test('Python '+label,async t=>{
  const a=await setup(t,config);a.tool=py;const events=await a.chat(opts);
  assert.ok(!a.seen[0].includes(py));assert.ok(!events.some(e=>e.run));assert.equal(await a.usage(),config.used||0);
});
test('Python downgrade during generation uses current daily limit',async t=>{
  const a=await setup(t,{used:3});a.tool=py;a.before=()=>a.store.users.update('a',u=>{u.plan='free';});
  const events=await a.chat();assert.ok(a.seen[0].includes(py));assert.ok(!events.some(e=>e.run));assert.equal(await a.usage(),3);
});
test('two concurrent chats share one remaining Python run in a single worker',{timeout:15000},async t=>{
  const a=await setup(t,{parallel:true,plan:'free',used:2});a.tool=py;
  const events=(await Promise.all([a.chat(),a.chat()])).flat();
  assert.equal(a.seen.length,2);assert.ok(a.seen.every(tools=>tools.includes(py)));
  assert.deepEqual(events.filter(e=>e.run).map(e=>e.run.out.trim()),['12345']);assert.equal(await a.usage(),3);
});
