'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),http=require('node:http');
const {copyApp,seed,rm,startServer}=require('../test/helpers');
function fixture(t){
  const root=copyApp();t.after(()=>rm(root));
  seed(root,{users:['a','b'].map(id=>({id,login:'user'+id,email:id+'@example.org',plan:'pro',until:Date.now()+1e10})),sessions:{one:'a',two:'b'}});
  return root;
}
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn){
  for(let i=0;i<200;i++){const value=await fn();if(value)return value;await delay(25);}
  assert.fail('timed out waiting for state');
}
test('HTTP: a real Linux launch survives server SIGKILL and is not replayed',{timeout:25000,skip:process.platform!=='linux'},async t=>{
  const root=fixture(t),home=root+'/data/cloud/a/';let count=0,s;
  const mock=http.createServer(async(req,res)=>{
    let body='';for await(const c of req)body+=c;
    if(!JSON.parse(body).stream)return res.end(JSON.stringify({choices:[{message:{content:'ok'}}]}));
    count++;res.writeHead(200,{'Content-Type':'text/event-stream'});
    const command='echo start >> marker; for i in {1..500}; do test -f release && break; sleep .05; done';
    const tool_calls=[{index:0,id:'call0',function:{name:'computer_run',arguments:JSON.stringify({command,cwd:'~',background:true})}}];
    const choice=count===1?{delta:{tool_calls},finish_reason:'tool_calls'}:{delta:{content:'done'},finish_reason:'stop'};
    res.end('data: '+JSON.stringify({choices:[choice]})+'\n\ndata: [DONE]\n\n');
  });
  await new Promise(ok=>mock.listen(0,'127.0.0.1',ok));
  t.after(async()=>{mock.closeAllConnections();mock.close();if(fs.existsSync(home))fs.writeFileSync(home+'release','');if(s)await s.stop();});
  fs.writeFileSync(root+'/data/models.json',JSON.stringify([{id:'m',name:'Mock',modelId:'mock',baseUrl:`http://127.0.0.1:${mock.address().port}`,apiKey:'dummy'}]));
  fs.writeFileSync(root+'/data/settings.json',JSON.stringify({browser:false,selfcheck:false}));
  const env={CLOUD_RUNNER:'local'},mid='m1';s=await startServer(root,env);
  const headers={Cookie:'premier_session=one','Content-Type':'application/json'};
  const r=await fetch(s.base+'/api/chat',{method:'POST',headers,body:JSON.stringify({mid,model:'m',cloud:true,messages:[{role:'user',content:'проверь файлы'}]})});
  assert.equal(r.status,200);const taskId=r.headers.get('x-premier-task-id'),url='/api/chat/task?taskId='+taskId;
  const text=await r.text();assert.ok(!text.includes('pid:['));
  const query=url+'&checkProcesses=1';
  const read=async()=> (await s.req('GET',query,{token:'one'})).json;
  assert.equal((await s.req('GET',url,{token:'one'})).json.processChecks,undefined);
  assert.equal((await s.req('GET',query,{token:'two'})).status,404);
  assert.equal((await s.req('GET',query,{})).status,401);
  const first=await read();assert.equal(first.operations[0].status,'launched');
  assert.deepEqual(first.processChecks,[{seq:1,runner:'local',state:'running'}]);
  assert.ok(!JSON.stringify(first).includes('pid:['));
  await s.crash();s=null;s=await startServer(root,env);
  assert.deepEqual((await read()).processChecks,first.processChecks);
  const decision=async()=> (await s.req('GET',url+'&replayPlan=1',{token:'one'})).json.replayPlan.steps[0];
  assert.equal((await decision()).reason,'process_running');
  fs.writeFileSync(home+'release','');await until(async()=>(await read()).processChecks[0].state==='exited');
  assert.equal((await decision()).action,'verify');
  const last=await read();assert.equal(last.operations[0].status,'launched');
  assert.deepEqual(last.progress,first.progress);assert.equal(last.progress.completedThrough,0);
  assert.equal(count,2);assert.equal(fs.readFileSync(home+'marker','utf8'),'start\n');
});
function setup(t,mode='local'){
  const root=fixture(t),{db,tasks}=require(root+'/db');t.after(()=>{if(db.isOpen)db.close();});
  const old=process.env.CLOUD_RUNNER;process.env.CLOUD_RUNNER=mode;
  try{require(root+'/cloud');}finally{if(old===undefined)delete process.env.CLOUD_RUNNER;else process.env.CLOUD_RUNNER=old;}
  fs.mkdirSync(root+'/data/cloud/a',{recursive:true});tasks.start('a','t','m');
  function add(ref,seq=1,save){
    tasks.record('a','t',{tools:seq});
    return tasks.operation('a','t',{seq,round:1,tool:'computer_run',status:'launched',cid:null,reason:null,signal:null,exitCode:null,startedAt:1,finishedAt:2,durationMs:1},save,ref);
  }
  return {root,db,tasks,add,read:()=>tasks.checkProcesses('a','t')};
}
function local(pid=process.pid){
  const stamp=fs.readFileSync(`/proc/${pid}/stat`,'utf8').split(') ').at(-1).split(' ')[19];
  return {runner:'local',pid,identity:[stamp,fs.readFileSync('/proc/sys/kernel/random/boot_id','utf8').trim(),fs.readlinkSync('/proc/self/ns/pid')].join(':')};
}
const linux={skip:process.platform!=='linux'};
test('same PID with a different start time is not the original process',linux,async t=>{
  const {add,read}=setup(t),ref=local();add({...ref,identity:ref.identity.replace(/^\d+/,v=>String(BigInt(v)+1n))});
  assert.equal((await read())[0].state,'pid_reused');
});
test('different PID namespace is a different environment',linux,async t=>{
  const {add,read}=setup(t),ref=local();add({...ref,identity:ref.identity.replace(/pid:\[\d+\]/,'pid:[1]')});
  assert.equal((await read())[0].state,'environment_changed');
});
test('paused child is not mistaken for an exit; probe does not resume it',linux,async t=>{
  const {add,read}=setup(t),child=require('node:child_process').spawn('sleep',['15']);t.after(()=>child.kill('SIGKILL'));
  add(local(child.pid));child.kill('SIGSTOP');await until(async()=>(await read())[0].state==='paused');
  assert.equal((await read())[0].state,'paused');child.kill('SIGCONT');assert.equal((await read())[0].state,'running');
});
test('disabled environment never probes the local PID',linux,async t=>{
  const {add,read}=setup(t,'off');add(local());assert.equal((await read())[0].state,'unavailable');
});
test('older launches or malformed identities remain unknown',async t=>{
  const {add,read}=setup(t);add(null);add({runner:'local',pid:1,identity:'bad'},2);
  assert.deepEqual((await read()).map(r=>r.state),['unknown','unknown']);
});
const desktop={runner:'desktop',identity:'a'.repeat(18)};
test('offline helper and cross-owner check',async t=>{
  const {tasks,add,read}=setup(t);add(desktop);assert.deepEqual(await tasks.checkProcesses('b','t'),[]);
  assert.equal((await read())[0].state,'unavailable');
});
test('operation rollback, duplicate and cascade',async t=>{
  const {db,add,read,tasks}=setup(t);assert.throws(()=>add(desktop,1,()=>{throw Error('rollback');}));
  assert.deepEqual(await read(),[]);assert.equal(add(desktop),true);assert.equal(add(null),false);
  assert.equal((await read()).length,1);db.exec('DELETE FROM chat_tasks');
  assert.equal(db.prepare('SELECT count(*) AS n FROM chat_task_processes').get().n,0);
});
test('pre-4.4 database migrates without inferring process identities',async t=>{
  const {root,db,add}=setup(t);add(null);db.exec('DROP TABLE chat_task_processes');db.close();delete require.cache[require.resolve(root+'/db')];
  const updated=require(root+'/db');t.after(()=>updated.db.close());
  assert.equal((await updated.tasks.checkProcesses('a','t'))[0].state,'unknown');
  assert.deepEqual(updated.db.prepare('PRAGMA foreign_key_check').all(),[]);
});
