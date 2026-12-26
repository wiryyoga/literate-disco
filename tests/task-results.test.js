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
test('HTTP: partial response and tool previews survive SIGKILL mid-stream without replay',{timeout:15000},async t=>{
  const root=fixture(t);let count=0,s;
  const mock=http.createServer(async(req,res)=>{
    let body='';for await(const c of req)body+=c;
    if(!JSON.parse(body).stream)return res.end(JSON.stringify({choices:[{message:{content:'ok'}}]}));
    count++;res.writeHead(200,{'Content-Type':'text/event-stream'});
    if(count>1){res.write('data: '+JSON.stringify({choices:[{delta:{content:'Вторая ',reasoning_content:'hidden-reasoning'}}]})+'\n\ndata: '+JSON.stringify({choices:[{delta:{content:'часть 🌍'}}]})+'\n\n');return;}
    const tool_calls=[['computer_write',{path:'~/my file.txt',content:'old'}],['computer_edit',{path:'~/my file.txt',old:'old',new:'updated'}],
      ['computer_run',{command:'printf build-output; mkdir -p build; printf partial > build/result.txt; exit 7',cwd:'~'}],
      ['run_python',{code:'print("python-output"); open("report.txt","w").write("python")'}]].map(([name,args],index)=>({index,id:'call'+index,function:{name,arguments:JSON.stringify(args)}}));
    res.end('data: '+JSON.stringify({choices:[{delta:{content:'Начало',tool_calls},finish_reason:'tool_calls'}]})+'\n\ndata: [DONE]\n\n');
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
  let before=await state();
  for(let i=0;i<80&&!before.results.text.endsWith('🌍');i++){
    await new Promise(ok=>setTimeout(ok,25));before=await state();
  }
  assert.equal(before.status,'running');
  assert.equal(before.results.text,'Начало\n\nВторая часть 🌍');
  assert.deepEqual(before.results.outputs.map(x=>x.seq),[3,4]);
  assert.match(before.results.outputs[0].text,/build-output/);
  assert.match(before.results.outputs[1].text,/python-output/);
  assert.doesNotMatch(JSON.stringify(before.results),/hidden-reasoning|report.txt|проверь файлы/);
  assert.equal(count,2);assert.equal(before.files.length,3,JSON.stringify(before));
  assert.deepEqual(before.files.map(f=>f.seq),[2,3,4]);assert.equal(before.operations[2].exitCode,7);
  await s.crash();s=null;await read;s=await startServer(root,env);
  const saved=await state();assert.equal(saved.status,'interrupted');assert.deepEqual(saved.files,before.files);assert.deepEqual(saved.results,before.results);
  for(const [i,file] of saved.files.entries()){
    assert.equal(file.available,true);assert.equal((await s.req('GET',file.url,{token:'one'})).text,['updated','partial','python'][i]);
    assert.notEqual((await s.req('GET',file.url,{token:'two'})).status,200);
  }
  assert.equal((await s.req('GET',url,{token:'two'})).status,404);assert.equal(count,2);
});
function setup(t){
  const root=fixture(t),store=require(root+'/db'),{tasks,db}=store;
  t.after(()=>db.close()); tasks.start('a','t','m');
  const results=tasks.results;
  return {db,tasks,results,write:results.writer('a','t'),get:()=>tasks.get('a','t').results};
}
test('ordered pages, reset replaces old answer, no private stream fields',t=>{
  const {write,get}=setup(t);
  write({t:'a'.repeat(5000)});write({t:'🌷'});assert.equal(get().text,'a'.repeat(5000)+'🌷');
  write({reset:true});write({r:'secret',ag:{args:'secret'},e:'secret',diag:{}});
  write({t:'Hello'});write({t:' world'});assert.equal(get().text,'Hello world');
});
test('text cap does not split emoji; reset restores budget',t=>{
  const {write,get}=setup(t);const text='x'.repeat(256*1024-1);
  write({t:text+'🌍'});write({t:'!'});assert.ok(get().text===text);assert.ok(get().textTruncated);
  write({reset:true});write({t:'новый'});assert.equal(get().text,'новый');assert.equal(get().textTruncated,false);
});
test('owner, instance, cancellation and cascade',t=>{
  const {db,tasks,results,write,get}=setup(t);write({t:'ok'});
  results.writer('b','t')({reset:true});require('../task-store')(db).results.writer('a','t')({t:'wrong'});
  assert.equal(results.get('b','t').text,'');tasks.record('a','t',{},'cancelled');
  write({reset:true});write({t:'late'});assert.equal(get().text,'ok');
  db.exec("DELETE FROM chat_tasks WHERE task_id='t'");assert.equal(db.prepare('SELECT count(*) n FROM chat_task_results').get().n,0);
});
test('Python channels clipped separately; immutable preview without source or arguments',t=>{
  const {tasks,results,get}=setup(t);tasks.record('a','t',{tools:1});
  const op={seq:1,round:1,tool:'run_python',status:'failed',startedAt:1,finishedAt:2,durationMs:1,cid:null,exitCode:1,reason:'exit',signal:null};
  const save=(uid,row,out)=>results.output(uid,'t',row,{run:{code:'private',out,err:'trace'}});
  save('a',op,'missing');tasks.operation('a','t',op);save('b',op,'wrong');save('a',op,'x'.repeat(9000));save('a',op,'duplicate');
  assert.deepEqual(get().outputs,[{seq:1,channel:'err',text:'trace',truncated:false},{seq:1,channel:'out',text:'x'.repeat(4096),truncated:true}]);
});
test('upgrade without results retains previous task and initializes empty snapshot',t=>{
  const root=fixture(t),store=require(root+'/db');store.tasks.start('a','t','m');store.tasks.record('a','t',{},'complete');
  store.db.exec('DROP TABLE chat_task_results');store.db.close();delete require.cache[require.resolve(root+'/db')];
  const next=require(root+'/db');t.after(()=>next.db.close());const row=next.tasks.get('a','t');
  assert.equal(row.status,'completed');assert.deepEqual(row.results,{text:'',textTruncated:false,outputs:[],savedAt:null});
  assert.deepEqual(next.db.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('operation preview excludes code and the rest of the stream event',()=>{
  let preview;
  const op=require('../task-operation')('run_python',1,1,new AbortController().signal,()=>{},(_,p)=>{preview=p;});
  op.emit({run:{exit:0,code:'private',out:'ok',err:'',files:['private']},r:'private'});
  assert.deepEqual(preview,{run:{out:'ok',err:''}});
});
test('normal completion freezes published answer and rejects late reset',t=>{
  const {tasks,write,get}=setup(t);write({t:'done'});tasks.record('a','t',{},'complete');
  const row=get();assert.equal(row.text,'done');write({reset:true});write({t:'late'});assert.deepEqual(get(),row);
});
