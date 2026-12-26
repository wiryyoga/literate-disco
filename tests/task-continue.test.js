'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),http=require('node:http'),vm=require('node:vm');
const {copyApp,seed,rm,startServer}=require('../test/helpers');
const client=require('./stage1-client');
const id='ad15eb3b-1339-4b14-b93b-6109865b1190';
const tick=()=>new Promise(ok=>setImmediate(ok));
for(const lang of ['ru','en']){
  function setup(blockedBy=null){
    const m={id:'old',taskId:id,r:'a',err:'offline',t:'fragment'},c={id:'c',msgs:[{r:'u',t:'original'},m]};
    const box={dataset:{taskSlot:'1'},isConnected:true,replaceChildren(){this.innerHTML=''},setAttribute(){},removeAttribute(){}};
    const sent=[],row={mid:'old',taskId:id,status:'interrupted',files:[],canContinue:true,replayPlan:{blockedBy}};
    const ctx=client(lang,async(url,opts)=>{
      if(url.startsWith('/api/chat/task?'))return Response.json(row);
      sent.push(JSON.parse(opts.body));return new Response('continued',{headers:{'Content-Type':'text/plain'}});
    });
    ctx.AbortSignal=AbortSignal;ctx.S.cur='c';ctx.cur=()=>c;ctx.uid=()=> 'new';ctx.document.documentElement={lang};ctx.CFG={};
    const card=vm.runInContext(fs.readFileSync(__dirname+'/../public/js/task-card.js','utf8')+'\nTaskCard',ctx);
    return {row,c,sent,box,ctx,mount:async()=>{card.mount(c,{querySelectorAll:()=>[box]});await tick()},click:()=>box.onclick({target:{closest:()=>({dataset:{continue:''}})},stopPropagation(){}})};
  }
  test(lang+' click twice sends once and keeps original',async()=>{
    const x=setup();await x.mount();assert.match(x.box.innerHTML,lang==='ru'?/Продолжить задачу/:/Continue task/);
    x.click();x.click();await tick();await tick();assert.equal(x.sent.length,1);assert.equal(x.sent[0].continueFrom,id);assert.equal(x.sent[0].continueTools,1);assert.equal(x.sent[0].parentMid,'old');assert.equal(x.sent[0].mid,'new');assert.equal(x.c.msgs[1].t,'fragment');assert.equal(x.c.msgs[2].t,'continued');
  });
  test(lang+' review required: no POST',async()=>{const x=setup('review_required');await x.mount();x.click();await tick();assert.equal(x.sent.length,0);assert.match(x.box.innerHTML,/role="status"/)});
  test(lang+' switching chats cancels pending click',async()=>{const x=setup();await x.mount();x.click();x.ctx.cur=()=>({msgs:[]});await tick();assert.equal(x.sent.length,0)});
  test(lang+' cancelled or already continued: no button',async()=>{const x=setup();x.row.canContinue=false;await x.mount();assert.equal(x.box.hidden,true)});
}
test('HTTP: ownership, stale file, racing requests, new file, protected original and durable link',{timeout:30000},async t=>{
  const root=copyApp();seed(root,{users:['a','b'].map(id=>({id,login:'test'+id,email:id+'@example.org',plan:'pro',until:Date.now()+1e10})),sessions:{one:'a',two:'b'}});
  const requests=[];let s;
  const mock=http.createServer(async(req,res)=>{
    let body='';for await(const chunk of req)body+=chunk;const b=JSON.parse(body);
    if(!b.stream)return res.end(JSON.stringify({choices:[{message:{content:'ok'}}]}));
    requests.push(b);
    const tool_calls=[['computer_write',{path:'~/old.txt',content:'overwrite'}],['computer_write',{path:'~/new.txt',content:'fresh'}],['computer_run',{command:'touch forbidden'}]].map(([name,args],index)=>({index,id:'c'+index,function:{name,arguments:JSON.stringify(args)}}));
    const delta=requests.length===1?{tool_calls}:{content:'continued'};
    res.writeHead(200,{'Content-Type':'text/event-stream'});res.end('data: '+JSON.stringify({choices:[{delta,finish_reason:delta.tool_calls?'tool_calls':'stop'}]})+'\n\ndata: [DONE]\n\n');
  });
  await new Promise(ok=>mock.listen(0,'127.0.0.1',ok));
  fs.writeFileSync(root+'/data/models.json',JSON.stringify([{id:'m',name:'Mock',modelId:'mock',baseUrl:`http://127.0.0.1:${mock.address().port}`,apiKey:'dummy'}]));
  fs.writeFileSync(root+'/data/settings.json',JSON.stringify({browser:false,selfcheck:false,code:false}));
  const {tasks,db}=require(root+'/db');t.after(async()=>{if(s)await s.stop();mock.closeAllConnections();mock.close();db.close();rm(root)});
  const home=root+'/data/cloud/a/';fs.mkdirSync(home,{recursive:true});
  for(const [key,file,reason] of [[id,'old.txt','orphan_timeout'],['stale','stale.txt','length'],['cancel','cancel.txt','cancelled'],['done','done.txt','complete']]){
    fs.writeFileSync(home+file,'original');tasks.start('a',key,'old');tasks.record('a',key,{tools:1});
    tasks.results.writer('a',key)({t:'prior fragment'});
    tasks.operation('a',key,{seq:1,round:1,tool:'computer_write',status:'completed',startedAt:1,finishedAt:2,durationMs:1,cid:null,exitCode:null,reason:null,signal:null},()=>tasks.files.register('a',key,1,'cloud',file));tasks.record('a',key,{tools:1},reason);
  }
  const env={CLOUD_RUNNER:'local'};s=await startServer(root,env);
  const post=(mid,over={},token='one')=>s.req('POST','/api/chat',{token,body:{mid,continueFrom:id,parentMid:'old',model:'m',cloud:true,messages:[{role:'user',content:'finish my files'}],...over}});
  assert.equal((await post('x',{},'two')).status,404);assert.equal((await post('x',{parentMid:'wrong'})).status,404);
  fs.writeFileSync(home+'stale.txt','modified');
  for(const key of ['stale','cancel','done'])assert.equal((await post('x',{continueFrom:key})).status,409);
  assert.equal(requests.length,0);
  const results=await Promise.all([post('one'),post('two')]);assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const child=tasks.child('a',id);assert.ok(child&&child!==id);assert.equal(tasks.child('b',id),undefined);
  assert.equal(requests.length,2);assert.match(JSON.stringify(requests[0].messages),/prior fragment/);assert.ok(!JSON.stringify(requests[0]).includes(id));
  assert.equal(fs.readFileSync(home+'old.txt','utf8'),'original');assert.equal(fs.readFileSync(home+'new.txt','utf8'),'fresh');assert.ok(!fs.existsSync(home+'forbidden'));
  assert.equal(tasks.get('a',id).status,'interrupted');assert.equal(tasks.get('a',child).files[0].name,'new.txt');
  await s.stop();s=await startServer(root,env);assert.equal((await post('again')).status,409);assert.equal(requests.length,2);
});
