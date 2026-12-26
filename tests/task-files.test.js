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
function setup(t){
  const root=fixture(t),store=require(root+'/db'),tasks=store.tasks;
  t.after(()=>store.db.close());
  const home=root+'/data/cloud/a';fs.mkdirSync(home,{recursive:true});
  tasks.start('a','t','m');tasks.record('a','t',{tools:2});
  for(const seq of [1,2])tasks.operation('a','t',{seq,round:1,tool:'computer_write',status:'completed',startedAt:1,finishedAt:2,durationMs:1,cid:null,exitCode:null,reason:null,signal:null});
  const register=(name,seq=1)=>tasks.files.register('a','t',seq,'cloud',name);
  return {root,home,store,tasks,register,list:()=>tasks.get('a','t').files};
}
test('owner-only access, immutable terminal state and cascade',t=>{
  const {home,store,tasks,register,list}=setup(t);fs.writeFileSync(home+'/a','');
  assert.equal(tasks.files.register('b','t',1,'cloud','a'),false);
  assert.equal(require('../task-store')(store.db).files.register('a','t',1,'cloud','a'),false);
  assert.equal(register('a',3),false);assert.ok(register('a'));assert.equal(list()[0].size,0);
  assert.deepEqual(tasks.files.list('b','t'),[]);tasks.record('a','t',{},'complete');assert.equal(register('a',2),false);
  store.users.remove('a');assert.equal(store.db.prepare('SELECT count(*) n FROM chat_task_files').get().n,0);
});
test('same path updates once, stable file id, stale writes rejected',t=>{
  const {home,register,list}=setup(t);fs.writeFileSync(home+'/a','a');assert.ok(register('a'));
  const id=list()[0].fileId;fs.writeFileSync(home+'/a','new');assert.ok(register('a',2));assert.equal(register('a'),false);
  assert.equal(list().length,1);assert.equal(list()[0].seq,2);assert.equal(list()[0].fileId,id);assert.equal(list()[0].size,3);
});
test('rejects missing files, paths outside home, directories and links',t=>{
  const {home,register}=setup(t);fs.mkdirSync(home+'/d');fs.writeFileSync(home+'/d/x','ok');
  fs.symlinkSync(home+'/d',home+'/link');fs.symlinkSync(home+'/d/x',home+'/file');fs.linkSync(home+'/d/x',home+'/hard');
  for(const p of ['../a/d/x','/tmp/x','d','missing','link/x','file','hard','d/../file'])assert.equal(register(p),false,p);
});
test('same-size replacement, deletion and symlink substitution hide download URL',t=>{
  const {home,register,list}=setup(t);fs.writeFileSync(home+'/x','old');register('x');
  fs.writeFileSync(home+'/other','new');fs.renameSync(home+'/other',home+'/x');assert.equal(list()[0].reason,'changed');
  fs.unlinkSync(home+'/x');assert.equal(list()[0].available,false);fs.symlinkSync('/etc/hosts',home+'/x');assert.equal(list()[0].url,null);
});
test('cloud size limit preserves metadata without offering a broken download',t=>{
  const {root,home,register,list}=setup(t);fs.writeFileSync(home+'/big','');fs.truncateSync(home+'/big',25000001);register('big');
  assert.ok(list()[0].available);
  t.mock.method(require(root+'/cloud'),'openFile',()=>null);
  assert.equal(list()[0].reason,'too_large');assert.equal(list()[0].url,null);
});
test('direct image with no tool call, and owner-checked GLB',t=>{
  const {root,tasks,store,list}=setup(t);const image=require(root+'/image').save('a',Buffer.from('abc'),'png');
  assert.ok(tasks.files.saved('a','t',0,'image',image));assert.equal(list()[0].seq,null);
  const id='a'.repeat(32),dir=root+'/data/assets/'+id;fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(dir+'/model.glb','asset');
  store.kv.set('asset:'+id,{id,uid:'b'});assert.equal(tasks.files.saved('a','t',1,'asset',{id}),false);
  store.kv.set('asset:'+id,{id,uid:'a'});assert.ok(tasks.files.saved('a','t',1,'asset',{id}));assert.equal(list()[1].size,5);
});
test('overlapping tasks suppress speculative shell attribution without suppressing execution',async t=>{
  const {home,tasks}=setup(t);tasks.start('a','other','m2');const hits=[];
  await tasks.files.execute('a','t','computer_run',{},async()=>{fs.writeFileSync(home+'/out','y');return {};},r=>hits.push(r),assert.fail);
  assert.deepEqual(hits,[]);assert.ok(fs.existsSync(home+'/out'));
});
test('schema upgrade keeps pre-registry tasks, does not invent outputs',t=>{
  const root=fixture(t),db=require(root+'/db');db.tasks.start('a','old','m');db.tasks.record('a','old',{},'complete');
  db.db.exec('DROP TABLE chat_task_files');db.db.close();delete require.cache[require.resolve(root+'/db')];
  const updated=require(root+'/db');t.after(()=>updated.db.close());assert.deepEqual(updated.tasks.get('a','old').files,[]);
  assert.deepEqual(updated.db.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('HTTP: cloud writes, edit, failed build and Python survive SIGKILL, files downloadable without replay',{timeout:15000},async t=>{
  const root=fixture(t);let count=0,s;
  const mock=http.createServer(async(req,res)=>{
    let body='';for await(const c of req)body+=c;
    if(!JSON.parse(body).stream)return res.end(JSON.stringify({choices:[{message:{content:'ok'}}]}));
    count++;res.writeHead(200,{'Content-Type':'text/event-stream'});
    if(count>1){res.write(': waiting\n\n');return;}
    const tool_calls=[['computer_write',{path:'~/my file.txt',content:'old'}],['computer_edit',{path:'~/my file.txt',old:'old',new:'updated'}],
      ['computer_run',{command:'mkdir -p build; printf partial > build/result.txt; exit 7',cwd:'~'}],
      ['run_python',{code:'open("report.txt","w").write("python")'}]].map(([name,args],index)=>({index,id:'call'+index,function:{name,arguments:JSON.stringify(args)}}));
    res.end('data: '+JSON.stringify({choices:[{delta:{tool_calls},finish_reason:'tool_calls'}]})+'\n\ndata: [DONE]\n\n');
  });
  await new Promise(ok=>mock.listen(0,'127.0.0.1',ok));
  t.after(async()=>{mock.closeAllConnections();mock.close();if(s)await s.stop();});
  fs.writeFileSync(root+'/data/models.json',JSON.stringify([{id:'m',name:'Mock',modelId:'mock',baseUrl:`http://127.0.0.1:${mock.address().port}`,apiKey:'dummy'}]));
  fs.writeFileSync(root+'/data/settings.json',JSON.stringify({browser:false,selfcheck:false,code:true}));
  const env={CLOUD_RUNNER:'local',CODE_RUNNER:'local'};s=await startServer(root,env);
  const r=await fetch(s.base+'/api/chat',{method:'POST',headers:{Cookie:'premier_session=one','Content-Type':'application/json'},body:JSON.stringify({mid:'m1',model:'m',cloud:true,code:true,messages:[{role:'user',content:'проверь файлы'}]})});
  assert.equal(r.status,200);const read=r.text().catch(()=>null),url='/api/chat/task?taskId='+r.headers.get('x-premier-task-id');
  for(let i=0;i<200 && count<2;i++)await new Promise(ok=>setTimeout(ok,25));
  const state=async()=> (await s.req('GET',url,{token:'one'})).json;
  const before=await state();assert.equal(count,2);assert.equal(before.files.length,3,JSON.stringify(before));
  assert.deepEqual(before.files.map(f=>f.seq),[2,3,4]);assert.equal(before.operations[2].exitCode,7);
  await s.crash();s=null;await read;s=await startServer(root,env);
  const saved=await state();assert.equal(saved.status,'interrupted');assert.deepEqual(saved.files,before.files);
  for(const [i,file] of saved.files.entries()){
    assert.equal(file.available,true);assert.equal((await s.req('GET',file.url,{token:'one'})).text,['updated','partial','python'][i]);
    assert.notEqual((await s.req('GET',file.url,{token:'two'})).status,200);
  }
  assert.equal((await s.req('GET',url,{token:'two'})).status,404);assert.equal(count,2);
});
