'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http'), fs=require('node:fs');
const {copyApp,seed,startServer,rm}=require('../test/helpers');
const track=require('../task-operation');
function fixture(t){
  const root=copyApp();t.after(()=>rm(root));
  seed(root,{users:['a','b'].map(id=>({id,login:'user'+id,email:id+'@example.org',plan:'pro',until:Date.now()+1e10})),sessions:{one:'a',two:'b'}});
  return root;
}
function record(name,event,result,failure){
  const rows=[],sent=[];
  const op=track(name,1,1,new AbortController().signal,x=>sent.push(x),x=>rows.push(x));
  if(event){op.emit(event);assert.equal(sent[0],event);}
  op.finish(result,failure);op.finish('late');assert.equal(rows.length,1);return rows[0];
}
test('single immutable result per sequence, scoped by worker and owner, cascade on delete',t=>{
  const db=require(fixture(t)+'/db'),h=db.tasks;t.after(()=>db.db.close());
  h.start('a','t','m');h.record('a','t',{tools:2});
  const row=record('web_search',null,'ok');
  assert.equal(h.operation('b','t',row),false);
  assert.equal(require('../task-store')(db.db).operation('a','t',row),false);
  assert.equal(h.operation('a','t',row),true);
  assert.equal(h.operation('a','t',{...row,status:'failed'}),false);
  h.record('a','t',{},'complete');assert.equal(h.operation('a','t',{...row,seq:2}),false);
  assert.equal(h.get('a','t').operations[0].status,'completed');
  db.users.remove('a');assert.equal(db.db.prepare('SELECT count(*) n FROM chat_task_operations').get().n,0);
});
test('cancelled task accepts only the dispatched final callback without reopening',t=>{
  const db=require(fixture(t)+'/db'),h=db.tasks;t.after(()=>db.db.close());
  h.start('a','t','m');h.record('a','t',{tools:2},'cancelled');
  const row=record('computer_run',{agres:{state:'err',reason:'cancelled'}});
  assert.equal(h.operation('a','t',row),false);assert.ok(h.operation('a','t',{...row,seq:2}));
  assert.equal(h.get('a','t').operations[0].status,'cancelled');assert.equal(h.get('a','t').status,'cancelled');
});
for(const [label,event,status,reason] of [
  ['background launch',{state:'ok',diagnostics:{pid:22}},'launched',null],
  ['timeout',{state:'err',diagnostics:{reason:'timeout'}},'failed','timeout'],
  ['signal',{state:'err',diagnostics:{reason:'signal',signal:'SIGTERM'}},'failed','signal'],
  ['unconfirmed',{state:'unknown'},'unknown','unknown'],
  ['guard',{state:'skipped',reason:'retry_limit'},'skipped','retry_limit'],
  ['approval refused',{state:'no'},'skipped','declined'],
  ['legacy desktop',{state:'err',out:'Код завершения 7 за 1 с'},'failed','exit']
]) test(label,()=>{
  const row=record('computer_run',{agres:event});assert.equal(row.status,status);assert.equal(row.reason,reason);
  if(label==='signal')assert.equal(row.signal,'SIGTERM');if(label==='legacy desktop')assert.equal(row.exitCode,7);
});
test('Python: error, timeout, successful run and blocked retry',()=>{
  const run=(exit,timeout)=>record('run_python',{run:{exit,timeout,code:'private'}});
  assert.equal(run(0).status,'completed');assert.equal(run(2).exitCode,2);assert.equal(run(0,true).reason,'timeout');
  assert.equal(record('run_python',null,null,'retry_limit').status,'skipped');
});
test('folder responses in both locales, no raw result',()=>{
  for(const text of ['Ошибка: secret','Error: secret']){
    const row=record('folder_read',null,text);assert.equal(row.status,'failed');assert.doesNotMatch(JSON.stringify(row),/secret/);
  }
  for(const text of ['Пользователь ОТКЛОНИЛ изменение','The user DENIED this change'])assert.equal(record('folder_edit',null,text).reason,'declined');
});
test('HTTP: ordered operations survive SIGKILL during the next model round, private and not replayed',{timeout:15000},async t=>{
  const root=fixture(t);let count=0,s;
  const mock=http.createServer(async(req,res)=>{
    let body='';for await(const c of req)body+=c;
    if(!JSON.parse(body).stream)return res.end(JSON.stringify({choices:[{message:{content:'ok'}}]}));
    count++;res.writeHead(200,{'Content-Type':'text/event-stream'});
    if(count>1){res.write(': waiting\n\n');return;}
    const tool_calls=[['computer_write',{path:'~/secret.txt',content:'private'}],['computer_run',{command:'printf private; exit 7',cwd:'~'}],['secret_tool',{}]].map(([name,args],index)=>({index,id:'call'+index,function:{name,arguments:JSON.stringify(args)}}));
    res.end('data: '+JSON.stringify({choices:[{delta:{tool_calls},finish_reason:'tool_calls'}]})+'\n\ndata: [DONE]\n\n');
  });
  await new Promise(ok=>mock.listen(0,'127.0.0.1',ok));
  t.after(async()=>{mock.closeAllConnections();mock.close();if(s)await s.stop();});
  fs.writeFileSync(root+'/data/models.json',JSON.stringify([{id:'m',name:'Mock',modelId:'mock',baseUrl:`http://127.0.0.1:${mock.address().port}`,apiKey:'dummy'}]));
  fs.writeFileSync(root+'/data/settings.json',JSON.stringify({browser:false,selfcheck:false,code:false}));
  s=await startServer(root,{CLOUD_RUNNER:'local'});
  const r=await fetch(s.base+'/api/chat',{method:'POST',headers:{Cookie:'premier_session=one','Content-Type':'application/json'},body:JSON.stringify({mid:'m1',model:'m',cloud:true,messages:[{role:'user',content:'проверь файлы'}]})});
  assert.equal(r.status,200);const read=r.text().catch(()=>null),url='/api/chat/task?taskId='+r.headers.get('x-premier-task-id');
  for(let i=0;i<160 && count<2;i++)await new Promise(ok=>setTimeout(ok,25));
  const state=async()=> (await s.req('GET',url,{token:'one'})).json;
  const before=await state();assert.equal(count,2,JSON.stringify(before));assert.equal(before.status,'running');
  assert.deepEqual(before.operations.map(o=>[o.seq,o.round,o.tool,o.status,o.reason,o.exitCode]),[
    [1,1,'computer_write','completed',null,null],[2,1,'computer_run','failed','exit',7],[3,1,'unknown','failed','unavailable',null]]);
  assert.equal(before.progress.lastSuccessfulStep.seq,1);
  assert.equal(before.progress.lastSuccessfulStep.tool,'computer_write');
  assert.equal(before.progress.completedThrough,1);
  assert.deepEqual(before.progress.firstUnconfirmedStep,{seq:2,reason:'failed'});
  assert.match(before.operations[1].cid,/^[0-9a-f]{18}$/);
  for(const o of before.operations)assert.ok(o.finishedAt>=o.startedAt && o.durationMs>=0);
  assert.doesNotMatch(JSON.stringify(before.operations),/secret|private/);
  await s.crash();s=null;await read;s=await startServer(root,{CLOUD_RUNNER:'local'});
  const saved=await state();assert.equal(saved.status,'interrupted');assert.deepEqual(saved.operations,before.operations);
  assert.deepEqual(saved.progress,before.progress);
  assert.equal((await s.req('GET',url,{token:'two'})).status,404);assert.equal(count,2);
});
test('migration from a database without operations keeps old tasks and is repeatable',t=>{
  const file=fixture(t)+'/db';const old=require(file);
  old.tasks.start('a','existing','m');old.tasks.record('a','existing',{tools:3},'complete');
  old.db.exec('DROP TABLE chat_task_operations');old.db.close();
  for(let i=0;i<2;i++){
    delete require.cache[require.resolve(file)];const current=require(file);
    try {
      const row=current.tasks.get('a','existing');assert.equal(row.status,'completed');
      assert.equal(row.tools,3);assert.deepEqual(row.operations,[]);
      assert.equal(current.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    } finally { current.db.close(); }
  }
});
