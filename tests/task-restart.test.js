'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),http=require('node:http');
const {copyApp,seed,rm,startServer}=require('../test/helpers');
function fixture(t){
  const root=copyApp();
  seed(root,{users:['a','b'].map(id=>({id,login:'user'+id,email:id+'@example.org',plan:'pro',until:Date.now()+1e10})),sessions:{one:'a',two:'b'}});
  return root;
}
// Keep the second model round open until the snapshot is visible via HTTP.
for(const [signal,method,reason] of [['SIGTERM','stop','server_shutdown'],['SIGKILL','crash','server_restart']])
test(`restart: ${signal} during streaming, then a second restart without replay`,{timeout:30000},async t=>{
  const root=fixture(t);let count=0,probes=0,unexpected=0,s;
  const mock=http.createServer(async(req,res)=>{
    let body='';for await(const c of req)body+=c;
    const msg=JSON.parse(body);
    if(!msg.stream){
      if(msg.stream===false && [1,16].includes(msg.max_tokens) && JSON.stringify(msg.messages)===JSON.stringify([{role:"user",content:"1"}]))probes++;
      else unexpected++;
      return res.end(JSON.stringify({choices:[{message:{content:'ok'}}]}));
    }
    count++;res.writeHead(200,{'Content-Type':'text/event-stream'});
    if(count>1){res.write('data: '+JSON.stringify({choices:[{delta:{content:'Вторая ',reasoning_content:'hidden-reasoning'}}]})+'\n\ndata: '+JSON.stringify({choices:[{delta:{content:'часть 🌍'}}]})+'\n\n');return;}
    const tool_calls=[['computer_write',{path:'~/my file.txt',content:'old'}],['computer_edit',{path:'~/my file.txt',old:'old',new:'updated'}],
      ['computer_run',{command:'printf build-output; mkdir -p build; printf partial >> build/result.txt; exit 7',cwd:'~'}],
      ['run_python',{code:'print("python-output"); open("report.txt","w").write("python")'}]].map(([name,args],index)=>({index,id:'call'+index,function:{name,arguments:JSON.stringify(args)}}));
    res.end('data: '+JSON.stringify({choices:[{delta:{content:'Начало',tool_calls},finish_reason:'tool_calls'}]})+'\n\ndata: [DONE]\n\n');
  });
  await new Promise(ok=>mock.listen(0,'127.0.0.1',ok));
  t.after(async()=>{mock.closeAllConnections();mock.close();if(s)await s.stop();rm(root);});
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
  assert.deepEqual(before.fileChecks.map(f=>f.steps),[[1,2],[3],[4]]);
  assert.deepEqual(before.fileChecks.map(f=>f.reusable),[true,false,true]);
  assert.ok(before.fileChecks.every(f=>f.downloadable && f.state==='unchanged'));
  assert.equal(before.progress.lastSuccessfulStep.seq,4);
  assert.equal(before.progress.lastSuccessfulStep.tool,'run_python');
  assert.equal(before.progress.completedThrough,2);
  assert.deepEqual(before.progress.firstUnconfirmedStep,{seq:3,reason:'failed'});
  const points=before.checkpoints;
  assert.deepEqual(points.map(p=>p.seq),[0,1,2,3,4]);
  assert.deepEqual(points.slice(1).map(p=>p.status),before.operations.map(o=>o.status));
  assert.equal(points[3].status,'failed');
  assert.deepEqual(points[1].fileIds,points[2].fileIds);
  for(const file of before.files)assert.deepEqual(points[file.seq].fileIds,[file.fileId]);
  assert.deepEqual(points[3].channels,['out']);assert.deepEqual(points[4].channels,['out']);
  assert.ok(points.every(p=>!p.incomplete));
  const calls=count;
  const marker=root+'/data/cloud/a/build/result.txt';
  assert.equal(fs.readFileSync(marker,'utf8'),'partial');
  await s[method]();s=null;await read;
  let first;
  for(let pass=0;pass<2;pass++){
    s=await startServer(root,env);
    const saved=await state();
    assert.equal(saved.status,'interrupted');
    assert.equal(saved.reason,reason);
    assert.deepEqual(saved.operations,before.operations);
    assert.deepEqual(saved.checkpoints,points);
    assert.deepEqual(saved.progress,before.progress);
    assert.deepEqual(saved.results,before.results);
    assert.deepEqual(saved.files,before.files);
    assert.deepEqual(saved.fileChecks,before.fileChecks);
    if(first)assert.deepEqual(saved,first);
    first=saved;
    const query=url+'&replayPlan=1';
    const decide=async()=> (await s.req('GET',query,{token:'one'})).json.replayPlan;
    assert.equal(saved.replayPlan,undefined);
    assert.equal((await s.req('GET',query,{token:'two'})).status,404);
    assert.equal((await s.req('GET',query,{})).status,401);
    const plan=await decide();
    assert.deepEqual(plan.retryQueue,[]);
    assert.deepEqual(plan.steps.map(x=>x.action),['skip','skip','verify','skip']);
    assert.equal(plan.steps[2].reason,'partial_outputs');
    assert.deepEqual(await decide(),plan);
    assert.equal((await s.req('GET',url,{token:'two'})).status,404);
    for(const [i,file] of saved.files.entries()){
      assert.equal(file.available,true);
      const res=await s.req('GET',file.url,{token:'one'});
      assert.equal(res.status,200);
      assert.equal(res.text,['updated','partial','python'][i]);
      const denied=await s.req('GET',file.url,{token:'two'});
      assert.notEqual(denied.status,200);
      assert.notEqual(denied.text,res.text);
    }
    assert.deepEqual(await state(),saved);
    if(pass===1){
      const target=root+'/data/cloud/a/my file.txt';
      fs.writeFileSync(target,'user changes');
      assert.deepEqual((await decide()).steps.slice(0,2).map(x=>x.action),['protect','protect']);
      assert.equal(fs.readFileSync(target,'utf8'),'user changes');
      fs.unlinkSync(target);
      assert.equal((await decide()).steps[0].reason,'file_missing');
    }
    await s.stop();s=null;
    assert.equal(fs.readFileSync(marker,'utf8'),'partial');
    assert.equal(count,calls);
    assert.equal(unexpected,0);
    t.diagnostic(`Total availability probes: ${probes}`);
  }
});
