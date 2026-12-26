'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),chromium=require('../browser'),A='https://a.example/',B='https://b.example/';
test('frame cache: owner only, TTL, bounded and JPEG only',()=>{
 const create=require('../timeline-frames');let now=0;const cache=create({now:()=>now,perUser:1,ttl:1000,limit:20});
 const body=Buffer.from([255,216,255,18,2,3,255,217]);const jpeg=body.toString('base64');
 assert(!cache.add('a','bad'));const f=cache.add('a',jpeg);assert(!cache.read('b',f.id));assert.deepEqual(cache.read('a',f.id),body);
 const g=cache.add('a',jpeg);assert(!cache.read('a',f.id));cache.add('b',jpeg);cache.add('c',jpeg);assert(!cache.read('a',g.id));
 const h=cache.add('a',jpeg);now+=1000;assert(!cache.read('a',h.id));cache.close();
});
test('HTTP: chat exposes live tools on next round, sees both tabs, streams activity and keeps sources', {skip:!chromium.available(),timeout:60000}, async t=>{
  const fs=require('node:fs'),http=require('node:http');
  const {copyApp,seed,startServer,rm}=require('../test/helpers');
  const root=copyApp();let app;const seen=[];
  const plan=[['browser_new_tab',{url:A}],['browser_extract',{format:'text'}],['browser_new_tab',{url:B+'next'}],['browser_tabs',{}],['browser_find',{text:'Next'}]];
  const mock=http.createServer(async(req,res)=>{
    let data='';for await(const c of req)data+=c;
    const body=JSON.parse(data);if(!body.stream)return res.end(JSON.stringify({choices:[{message:{content:'ok'}}]}));
    const call=plan[seen.length];seen.push(body);
    const delta=call?{content:'Round '+seen.length+'. ',tool_calls:[{index:0,id:'c'+seen.length,type:'function',function:{name:call[0],arguments:JSON.stringify(call[1])}}]}:{content:'two local documents'};
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    res.end('data: '+JSON.stringify({choices:[{delta,finish_reason:call?'tool_calls':'stop'}]})+'\n\ndata: [DONE]\n\n');
  });
  await new Promise(ok=>mock.listen(0,'127.0.0.1',ok));
  t.after(async()=>{await app?.stop();mock.closeAllConnections();mock.close();rm(root);});
  seed(root,{users:[{id:'u1',login:'anna',plan:'pro',until:Date.now()+1e9}]});
  fs.writeFileSync(root+'/data/models.json',JSON.stringify([{id:'demo',name:'Mock',modelId:'mock',baseUrl:`http://127.0.0.1:${mock.address().port}/v1`,apiKey:'dummy',vision:false}]));
  const env={CLOUD_RUNNER:'off',PROBE_MODELS:'off',NODE_OPTIONS:'--require="'+require.resolve('./fixtures/browser-core.cjs')+'"'};
  for(const k of ['NODE_PATH','LD_LIBRARY_PATH','CHROMIUM_PATH','BROWSER_NO_SANDBOX','TMPDIR','HOME'])if(process.env[k])env[k]=process.env[k];
  app=await startServer(root,env);
  const token='tok1',r=await app.req('POST','/api/chat',{token,body:{timeline:1,mid:'browserAITest',model:'demo',webMode:'on',cloudMode:'off',messages:[{role:'user',content:'Сравни две страницы в браузере'}]}});
  assert.equal(r.status,200,r.text.slice(0,250));assert.equal(seen.length,6,r.text.slice(-600));
  const names=i=>seen[i].tools.map(t=>t.function.name);
  assert(names(0).includes('browser_new_tab')&&!names(0).includes('browser_extract'));
  assert(names(1).includes('browser_extract')&&!names(1).includes('browser_screenshot'));
  const evidence=seen.at(-1).messages.filter(m=>m.role==='tool').map(m=>m.content);
  assert.match(evidence[1],/Example/);assert.match(evidence[3],/a\.example/);assert.match(evidence[3],/b\.example/);assert.match(evidence[4],/Next/);
  assert.match(r.text,/"s":"bai"/);assert.match(r.text,/two local documents/);
  const stream=r.text.split('\n').filter(x=>x.startsWith('{')).map(x=>JSON.parse(x));
  const tl=stream.map(x=>x.tl).filter(Boolean);
  assert.deepEqual(tl.filter(x=>x.tool).map(x=>x.tool),plan.map(([n])=>n));
  for(let seq=1;seq<=plan.length;seq++){
    const events=tl.filter(x=>x.seq===seq);
    assert.equal(events[0].status,'running');assert.equal(events.at(-1).status,'completed');assert(events.at(-1).durationMs>=0);
    assert(stream.findIndex(x=>x.t?.includes('Round '+seq))<stream.findIndex(x=>x.tl?.seq===seq));
  }
  const shot=tl.find(x=>x.frame);assert(shot,JSON.stringify(tl));
  const url='/api/chat/frame?id='+shot.frame.id;
  const image=await app.req('GET',url,{token});assert.equal(image.status,200);assert.equal(image.headers.get('content-type'),'image/jpeg');
  assert.match(image.headers.get('cache-control'),/no-store/);assert.equal((await app.req('GET',url)).status,404);
  assert(!r.text.includes('data:image/jpeg'));
  const state=(await app.req('GET','/api/browser/state',{token})).json;
  assert.equal(state.tabs.length,2);assert.deepEqual(state.activity.map(row=>[row.op,row.status]),plan.map(([name])=>[name.slice(8),'done']));
});


const {EventEmitter}=require('node:events');
const {create,AI,TOOLS,NAMES,observeScript,inspectScript}=require('../browser-session');
function setup(t){
 const pages=[],calls=[];
 const s=create({vault:{end(){},record(){},policy(){return {limit:6};}},holdWaitMs:100,settleMs:2,browser:{allowed:chromium.allowed,openPage:async()=>{
  let href='about:blank';const p=Object.assign(new EventEmitter(),{
   url:()=>href,title:async()=>new URL(href).hostname,mainFrame:()=>p,
   goto:async u=>{href=u;p.emit('framenavigated',p);},reload:async()=>p.goto(href),goForward:async()=>p.goto(B),
   mouse:{move:async(x,y)=>calls.push([x,y])},click:async()=>calls.push('click'),screenshot:async()=>Buffer.from(href),
   evaluate:async(fn,args)=>{
    if(fn===observeScript)return {items:[],text:'Article',title:'Page'};
    if(fn===inspectScript)return args===2?{field:true,label:'Search'}:{label:'Buy',box:[20,10,80,40]};
    if(fn===AI.readPage){calls.push(args);return {found:args.term==='Article',text:args.rect?'selected':args.mode==='tables'?'Model\tPrice':'Article'};}
   }
  });pages.push(p);return {page:p,close:async()=>{p.closed=true;}};
 }}});t.after(()=>s.closeAll());
 const status=()=>s.status('u'),input=(type,ev={})=>s.input('u',{type,tab:status().active,doc:status().doc,revision:status().revision,...ev});
 const ai=(op,args={},opts={})=>s.act('u','browser_'+op,args,opts);
 return {s,ai,pages,calls,input,status,open:()=>ai('open',{url:A})};
}

test('frame eligibility excludes a manual handoff, shared reading and subsequent AI readback',async t=>{
 const {open,input,ai}=setup(t);assert.equal((await open()).timelineFrame,true);
 await input('hold',{on:true});await input('share',{on:true});
 const shared=await ai('screenshot');assert(shared.image);assert(!shared.timelineFrame);
 await input('hold',{on:false});const after=await ai('screenshot');assert(after.image);assert(!after.timelineFrame);
});
test('no timeline frames from a private session even on a fresh AI tab',async t=>{
 const {open,input,ai,status}=setup(t);await open();await input('privacy',{on:true,confirm:true});
 await input('hold',{on:false});assert(status().private);
 const result=await ai('new_tab',{url:B});assert(result.image);assert(!result.timelineFrame);
});
