'use strict';
const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), http = require('node:http');
const {copyApp,seed,startServer,rm} = require('../test/helpers');
const {DatabaseSync} = require('node:sqlite');
const user = id=>({id,login:'login'+id,email:id+'@example.org',plan:'pro',until:Date.now()+1e10});
function fixture(){
  const dir=copyApp(); seed(dir,{users:[user('a'),user('b')],sessions:{one:'a',two:'b'}});return dir;
}
test('schema upgrade retains pre-existing accounts and chats; repeated setup is safe',t=>{
  const root=fixture(); t.after(()=>rm(root));
  const raw=new DatabaseSync(root+'/data/premier.db');
  raw.exec(`CREATE TABLE chats(uid TEXT NOT NULL,cid TEXT NOT NULL,v INTEGER NOT NULL,at INTEGER NOT NULL,data TEXT,PRIMARY KEY(uid,cid));
    INSERT INTO chats VALUES ('a','old',1,1,'{}');`);raw.close();
  const db=require(root+'/db');
  try {
    assert.equal(db.db.prepare('SELECT cid FROM chats').get().cid,'old');
    assert.equal(db.users.get('a').id,'a');
    const h=db.tasks; h.start('a','new','old');
    assert.equal(h.get('a','new').status,'running');
    assert.deepEqual(db.db.prepare('PRAGMA foreign_key_check').all(),[]);
  } finally {db.db.close();}
  delete require.cache[require.resolve(root+'/db')];const reopened=require(root+'/db');
  try {assert.equal(reopened.tasks.get('a','new').status,'running');} finally {reopened.db.close();}
});
test('ownership, timestamps, monotone counters, late callbacks, deletion and privacy',t=>{
  const root=fixture(),db=require(root+'/db'),h=db.tasks;t.after(()=>{db.db.close();rm(root);});
  h.start('a','t','m');assert.throws(()=>h.start('b','t','m'));assert.throws(()=>h.start('other','y','m'));
  assert.equal(h.get('b','t'),null); assert.equal(h.record('b','t',{},'complete'),false);
  assert.throws(()=>h.record('a','t',{},'private text'));
  h.record('a','t',{requests:3,tools:4,prompt:'private text'});h.record('a','t',{requests:1});
  assert.ok(h.record('a','t',{},'no_progress')); const row=h.get('a','t');
  assert.equal(row.status,'partial'); assert.equal(row.requests,3);assert.equal(row.tools,4);
  assert.equal(row.updatedAt,row.finishedAt);assert.ok(row.finishedAt>=row.startedAt);
  assert.doesNotMatch(JSON.stringify(row),/private|instance|pid|uid/);
  assert.equal(h.record('a','t',{requests:9},'complete'),false);assert.deepEqual(h.get('a','t'),row);
  db.users.remove('a');assert.equal(h.get('a','t'),null);
});
test('outcome classification and terminal state immutability',t=>{
  const root=fixture(),db=require(root+'/db'),h=db.tasks;t.after(()=>{db.db.close();rm(root);});
  for(const [reason,status] of Object.entries({budget_limit:'partial',error:'failed',timeout:'failed',empty:'failed',media_error:'failed',complete:'completed',length:'partial',cancelled:'cancelled',orphan_timeout:'interrupted',needs_clarification:'partial'})){
    h.start('a',reason,'same');h.record('a',reason,{},reason);assert.equal(h.get('a',reason).status,status);
  }
  assert.equal(h.shutdown(),0);
});
let dir,model,s,requests=0;
before(async()=>{
  dir=fixture();model=http.createServer(async(req,res)=>{
    let data='';for await(const c of req)data+=c;
    const body=JSON.parse(data);
    if(!body.stream)return res.end(JSON.stringify({choices:[{message:{content:'ok'}}]}));
    requests++; res.writeHead(200,{'Content-Type':'text/event-stream'});
    const input=body.messages.at(-1).content;
    res.write('data: '+JSON.stringify({choices:[{delta:{content:input==='empty'?'':'part'}}]})+'\n\n');
    if(input!=='hold')res.end('data: [DONE]\n\n');
  });await new Promise(resolve=>model.listen(0,'127.0.0.1',resolve));
  fs.writeFileSync(dir+'/data/models.json',JSON.stringify([{id:'m',name:'Mock',modelId:'mock',baseUrl:`http://127.0.0.1:${model.address().port}`,apiKey:'dummy'}]));
  fs.writeFileSync(dir+'/data/settings.json',JSON.stringify({browser:false,selfcheck:false,code:false}));
  s=await startServer(dir);
});
after(async()=>{if(s)await s.stop();model?.closeAllConnections();model?.close();if(dir)rm(dir);});
async function send(mid,input){
  const r=await fetch(s.base+'/api/chat',{method:'POST',headers:{Cookie:'premier_session=one','Content-Type':'application/json'},body:JSON.stringify({mid,model:'m',messages:[{role:'user',content:input}]})});
  assert.equal(r.status,200);const id=r.headers.get('x-premier-task-id');assert.ok(id);
  return {id,read:r.text().catch(()=>null)};
}
const state=(id,token='one')=>s.req('GET','/api/chat/task?taskId='+id,{token});
test('HTTP completion, private lookup, no mid, no output, normal restart',async()=>{
  const a=await send(undefined,'hello');await a.read;const row=(await state(a.id)).json;
  assert.equal(row.status,'completed');assert.equal(row.mid,null);assert.equal(row.requests,1);
  assert.equal((await state(a.id,'two')).status,404);assert.equal((await state(a.id,null)).status,401);
  const b=await send('m','empty');await b.read;assert.equal((await state(b.id)).json.reason,'empty');
  await s.stop();s=await startServer(dir);assert.deepEqual((await state(a.id)).json,row);
});
test('manual cancellation wins over late stream completion',async()=>{
  const a=await send('cancel','hold');assert.equal((await state(a.id)).json.status,'running');
  await s.req('POST','/api/chat/stop',{token:'one',body:{taskId:a.id}});await a.read;
  assert.equal((await state(a.id)).json.status,'cancelled');
});
for(const [action,reason] of [['stop','server_shutdown'],['crash','server_restart']])test('live request survives as interrupted: '+action,{timeout:12000},async()=>{
  const a=await send('live','hold');const row=(await state(a.id)).json;
  assert.equal(row.status,'running');assert.equal(row.finishedAt,null);assert.equal(row.requests,1);
  const n=requests;await s[action]();s=null;await a.read;s=await startServer(dir);
  const saved=(await state(a.id)).json;assert.equal(saved.status,'interrupted');assert.equal(saved.reason,reason);
  assert.equal(saved.startedAt,row.startedAt);assert.ok(saved.finishedAt>=row.startedAt);assert.equal(requests,n);
  assert.equal((await s.req('GET','/api/chat/resume?taskId='+a.id,{token:'one'})).status,404);
});
test('starting another worker leaves a live process alone', {timeout:12000},async()=>{
  const a=await send('parallel','hold');
  try {
    const second=await startServer(dir);
    try {assert.equal((await state(a.id)).json.status,'running');} finally {await second.stop();}
    assert.equal((await state(a.id)).json.status,'running');
  } finally {await s.req('POST','/api/chat/stop',{token:'one',body:{taskId:a.id}});await a.read;}
});
