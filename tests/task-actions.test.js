'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),http=require('node:http'),{createInterface}=require('node:readline'),{Readable}=require('node:stream');
const {copyApp,seed,rm,startServer}=require('../test/helpers');
const {fingerprint,guard}=require('../task-actions');
const run='computer_run',py='run_python',edit='computer_edit';
const cmd={command:'printf once >> once.txt'},code={code:'print("python restored")'};
const fp=(tool,args)=>fingerprint(tool,args,'cloud');
function fixture(t,configure){
  const root=copyApp();seed(root,{users:['a','b'].map(id=>({id,login:'test'+id,email:id+'@example.org',plan:'pro',until:Date.now()+1e10})),sessions:{one:'a',two:'b'}});
  configure?.(root);
  const {tasks,db}=require(root+'/db');t.after(()=>{db.close();rm(root)});
  const home=root+'/data/cloud/a/';fs.mkdirSync(home,{recursive:true});fs.writeFileSync(home+'src.txt','first');
  tasks.start('a','parent','old');
  function record(id,seq,tool,status,digest,register=false){
    tasks.record('a',id,{tools:seq});const bad=status==='failed';
    tasks.operation('a',id,{seq,round:1,tool,status,startedAt:1,finishedAt:2,durationMs:1,cid:null,exitCode:bad?7:0,reason:bad?'exit':null,signal:null},register?()=>tasks.files.register('a',id,seq,'cloud','src.txt'):null,null,digest);
  }
  return {home,root,tasks,db,record};
}
test('identity includes source, cwd, background, exact Python and ignores extra keys',()=>{
  assert.equal(fp(run,cmd),fp(run,{...cmd,ignore:true,cwd:'~'}));
  for(const alt of [{cwd:'~/x'},{background:true},{command:'other'}])assert.notEqual(fp(run,cmd),fp(run,{...cmd,...alt}));
  assert.notEqual(fp(run,cmd),fingerprint(run,cmd,'desktop'));
  assert.notEqual(fp(py,code),fp(py,{code:code.code+' '}));
});
for(const status of ['completed','launched','failed','legacy'])test('chain: '+status,t=>{
  const {tasks,db,record}=fixture(t);record('parent',1,run,status==='legacy'?'completed':status,status==='legacy'?null:fp(run,cmd));
  tasks.record('a','parent',{tools:1},'orphan_timeout');tasks.start('a','child','m2','parent');tasks.record('a','child',{},'orphan_timeout');tasks.start('a','next','m3','child');
  const check=guard(db,'a','next');assert.throws(()=>check(run,cmd,fp(run,cmd)));
  record('next',1,edit,'completed',fp(edit,{path:'src.txt',old:'before',new:'first'}),true);
  if(status==='failed')assert.equal(check(run,cmd,fp(run,cmd)).command,cmd.command);
  else assert.throws(()=>check(run,cmd,fp(run,cmd)));
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM chat_task_actions').all()).includes(cmd.command));
});
for(const mode of ['allow','deny','stale','retry'])test('HTTP continued tools: '+mode,{timeout:20000},async t=>{
  const calls=[[edit,{path:'~/src.txt',old:'first',new:'second'}],[run,{command:'touch duplicate'}],[run,cmd],[py,code],[run,cmd],[py,code]];
  if(mode==='retry')calls.unshift([run,cmd]);
  let count=0,s;
  const mock=http.createServer(async(req,res)=>{
    let body='';for await(const c of req)body+=c;
    if(!JSON.parse(body).stream)return res.end(JSON.stringify({choices:[{message:{content:'ok'}}]}));
    const tool_calls=calls.map(([name,args],index)=>({index,id:'call'+index,function:{name,arguments:JSON.stringify(args)}}));
    const delta=++count===1?{tool_calls}:{content:'end'};
    res.writeHead(200,{'Content-Type':'text/event-stream'});res.end('data: '+JSON.stringify({choices:[{delta,finish_reason:delta.tool_calls?'tool_calls':'stop'}]})+'\n\ndata: [DONE]\n\n');
  });
  await new Promise(ok=>mock.listen(0,'127.0.0.1',ok));
  try{
  const {home,root,tasks,record}=fixture(t,root=>{
    fs.writeFileSync(root+'/data/models.json',JSON.stringify([{id:'m',name:'Mock',modelId:'mock',baseUrl:`http://127.0.0.1:${mock.address().port}`,apiKey:'dummy'}]));
    fs.writeFileSync(root+'/data/settings.json',JSON.stringify({browser:false,selfcheck:false,code:true}));
  });
  record('parent',1,'computer_write','completed',null,true);
  record('parent',2,run,'completed',fp(run,{command:'touch duplicate'}));
  if(mode==='retry')record('parent',3,run,'failed',fp(run,cmd));
  tasks.record('a','parent',{tools:mode==='retry'?3:2},'orphan_timeout');
    s=await startServer(root,{CLOUD_RUNNER:'local',CODE_RUNNER:'local'});
    const r=await fetch(s.base+'/api/chat',{signal:AbortSignal.timeout(12000),method:'POST',headers:{Cookie:'premier_session=one','Content-Type':'application/json'},body:JSON.stringify({mid:'next',parentMid:'old',continueFrom:'parent',continueTools:1,model:'m',cloud:true,code:true,messages:[{role:'user',content:'проверь файлы'}]})});
    if(!r.ok)assert.fail(await r.text());const asked=[];
    for await(const line of createInterface({input:Readable.fromWeb(r.body)})){
      if(!line.trim())continue;
      const {ag}=JSON.parse(line);if(!ag?.ask)continue;
      if(mode==='allow') {
        const url=s.base+'/api/chat/resume?g=next&taskId='+r.headers.get('X-Premier-Task-Id');
        const replay=await fetch(url,{headers:{Cookie:'premier_session=one'},signal:AbortSignal.timeout(3000)});
        const pending=[];
        for await(const raw of createInterface({input:Readable.fromWeb(replay.body)})) {
          const e=JSON.parse(raw); if(e.ag?.ask)pending.push(e.ag.cid);
          if(e.ag?.cid===ag.cid)break;
        }
        assert.deepEqual(pending,[ag.cid]);
      }
      asked.push(ag.name);assert.equal(ag.why,'resume');assert.ok(!ag.args.expectedStamp);
      if(ag.name===edit&&mode==='stale')fs.writeFileSync(home+'src.txt','first USER');
      const decide=(token,ok)=>s.req('POST','/api/chat/agent',{token,body:{cid:ag.cid,ok}});
      assert.equal((await decide('two',true)).status,404);
      assert.equal((await decide('one',mode!=='deny')).status,200);
      assert.equal((await decide('one',true)).status,404);
    }
    const child=tasks.get('a',tasks.child('a','parent'));
    assert.deepEqual(asked,[edit,run,py],JSON.stringify(child.operations));
    assert.equal(fs.existsSync(home+'duplicate'),false);
    assert.equal(fs.readFileSync(home+'src.txt','utf8'),mode==='deny'?'first':mode==='stale'?'first USER':'second');
    if(mode==='deny')assert.ok(!fs.existsSync(home+'once.txt'));
    else assert.equal(fs.readFileSync(home+'once.txt','utf8'),'once');
    assert.equal(JSON.stringify(child.results).includes('python restored'),mode!=='deny');
    if(mode==='retry')assert.equal(child.operations[0].reason,'replay_guard');
    assert.deepEqual(child.operations.slice(mode==='retry'?1:0).map(o=>o.status),[mode==='deny'?'skipped':mode==='stale'?'failed':'completed','skipped',...Array(2).fill(mode==='deny'?'skipped':'completed'),'skipped','skipped']);
  }finally{mock.closeAllConnections();mock.close();if(s)await s.stop()}
});
