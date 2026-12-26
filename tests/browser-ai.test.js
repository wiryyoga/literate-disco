'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {create,AI,TOOLS,NAMES,observeScript,inspectScript}=require('../browser-session');
const chromium=require('../browser'),A='https://a.example/',B='https://b.example/';
const sleep=n=>new Promise(r=>setTimeout(r,n));
function setup(t){
 const pages=[],calls=[];
 const s=create({holdWaitMs:100,settleMs:2,browser:{allowed:chromium.allowed,openPage:async()=>{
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
test('16 distinct tools; inactive state is not a browser allocation',async t=>{
 const a=setup(t);assert.equal(NAMES.size,16);
 for(const tool of [...TOOLS,...AI.START,...AI.EXTRA])assert(NAMES.has(tool.function.name)&&tool.function.parameters.type==='object');
 assert.equal((await a.ai('tabs')).page,null);assert.equal(a.s.has('u'),false);
});
test('AI tab list, switch, close and isolation from background user tabs',async t=>{
 const {ai,input,status}=setup(t);await input('start');await input('navigate',{url:A});const privateID=status().active;
 await input('new');await input('navigate',{url:B});await input('hold',{on:false});const manual=status().active;
 await ai('new_tab',{url:A+'two'});const second=status().active;await ai('new_tab',{url:B+'three'});const third=status().active;
 const list=JSON.parse((await ai('tabs')).text);assert.deepEqual(list.map(v=>v.id),[second,third]);
 for(const id of [privateID,manual])await assert.rejects(ai('switch_tab',{id}),/Нет такой/);
 assert.equal((await ai('switch_tab',{id:second})).page.url,A+'two');
 assert((await ai('close_tab',{id:third})).executed);assert.equal(status().tabs.length,3);
 assert.equal((await ai('close_tab',{id:second})).errorKind,'declined');
});
test('fresh new_tab uses first slot; failed open rolls back; limit shared with manual client',async t=>{
 const {ai,status}=setup(t);await ai('new_tab',{url:A});assert.equal(status().tabs.length,1);
 const id=status().active;await assert.rejects(ai('new_tab',{url:'file:///x'}));assert.equal(status().active,id);
 for(let i=1;i<6;i++)await ai('new_tab',{url:B+i});await assert.rejects(ai('new_tab',{url:A}),/6/);assert.equal(status().tabs.length,6);
});
test('joint read is opt-in, no clicks or scrolling by AI, navigation revokes it',async t=>{
 const {ai,input,open,calls,pages,status}=setup(t);await open();await input('hold',{on:true});await input('share',{on:true});
 assert.equal((await ai('find',{text:'Article'})).image,null);assert.equal(calls[0].scroll,false);
 for(const op of ['click','new_tab','back','forward','reload','scroll','hover','type','open','switch_tab','close_tab'])assert.equal((await ai(op)).errorKind,'declined');
 assert.match((await ai('extract',{format:'tables'})).text,/Model\tPrice/);assert((await ai('screenshot')).image);
 await pages[0].goto(B);assert.equal(status().shared,false);assert.equal((await ai('extract')).errorKind,'timeout');
});
test('hover, forward, reload, find and bounded extraction',async t=>{
 const {ai,calls,open}=setup(t);await open();await ai('hover',{ref:1});assert.deepEqual(calls[0],[60,30]);
 assert.equal((await ai('forward')).page.url,B);assert.equal((await ai('reload')).page.url,B);
 await ai('find',{text:'Article'});assert(calls.at(-1).scroll);await ai('extract',{offset:1e10});assert.equal(calls.at(-1).offset,100000);
 await assert.rejects(ai('wait',{text:''}));assert.match((await ai('wait',{text:'Article'})).text,/Совпадение/);
});
test('region bound to frame; no input text or URL in journal',async t=>{
 const {input,status,open}=setup(t);await open();const r={x:10,y:10,w:800,h:200};
 assert.deepEqual(await input('region',r),{text:'selected'});
 for(const args of [{x:-1},{y:780},{doc:-1},{w:Infinity},{revision:0}])await assert.rejects(input('region',{...r,...args}));
 assert.deepEqual(Object.keys(status().activity[0]).sort(),['at','op','seq','status']);
});
test('emergency stop cancels pending approval, owners, retries and queued commands',async t=>{
 const {s,status,input,ai,open,calls}=setup(t);await open();let cancel=0,asked;
 const pending=ai('click',{ref:1},{owner:new Promise(()=>{}),stop:()=>cancel++,confirm:q=>s.ask('u',ev=>{asked=ev.cid;},q)});
 await sleep(10);assert(asked);const queued=ai('new_tab',{url:B});const halted=await input('halt');
 assert(halted.hold&&halted.halted);assert.equal(cancel,1);assert(!s.decide('u',asked,true));
 for(const r of [await pending,await queued,await ai('open',{url:B})])assert.equal(r.errorKind,'stopped');
 assert.equal(calls.length,0);await input('hold',{on:false});assert((await ai('tabs')).executed);
});
test('stop during wait does not block until timeout',async t=>{
 const {ai,input,open}=setup(t);await open();const pending=ai('wait',{text:'later',seconds:8});await sleep(20);await input('halt');assert.equal((await pending).errorKind,'stopped');
});
test('real Chromium: tables, visible text, delayed label, screen rectangle and two documents',{skip:!chromium.available(),timeout:45000},async t=>{
 const html=raw=>({contentType:'text/html',body:`<html><body><p>Available ${new URL(raw).hostname}</p><table><tr><th>GPU</th><th>Price</th></tr><tr><td>${raw.startsWith(A)?'Alpha':'Beta'}</td><td>49</td></tr></table><p hidden>hiddenMarker</p><textarea>fieldMarker</textarea><script>setTimeout(()=>{document.body.insertAdjacentHTML('beforeend','<p>Delivered</p>')},650)</script></body></html>`});
 const s=create({browser:{allowed:chromium.allowed,openPage:opts=>chromium.openPage({...opts,assetResolver:html})},settleMs:30});t.after(async()=>{await s.closeAll();await chromium.close();});
 const act=(op,args={})=>s.act('me','browser_'+op,args);await act('open',{url:A});const {active:tab,doc,revision}=s.status('me');
 const table=await act('extract',{format:'tables'});assert.match(table.text,/Alpha\t49/);
 const r=await s.input('me',{type:'region',tab,revision,doc,x:0,y:0,w:480,h:220});assert.match(r.text,/Available/);assert.doesNotMatch(r.text,/Marker/);
 assert.match((await act('wait',{text:'Delivered',seconds:3})).text,/Совпадение/);
 await act('new_tab',{url:B});assert.match((await act('extract',{format:'tables'})).text,/Beta\t49/);
 assert.match((await act('switch_tab',{id:tab})).text,/Alpha/);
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
    const delta=call?{tool_calls:[{index:0,id:'c'+seen.length,type:'function',function:{name:call[0],arguments:JSON.stringify(call[1])}}]}:{content:'two local documents'};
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
  const token='tok1',r=await app.req('POST','/api/chat',{token,body:{mid:'browserAITest',model:'demo',webMode:'on',cloudMode:'off',messages:[{role:'user',content:'Сравни две страницы в браузере'}]}});
  assert.equal(r.status,200,r.text.slice(0,250));assert.equal(seen.length,6,r.text.slice(-600));
  const names=i=>seen[i].tools.map(t=>t.function.name);
  assert(names(0).includes('browser_new_tab')&&!names(0).includes('browser_extract'));
  assert(names(1).includes('browser_extract')&&!names(1).includes('browser_screenshot'));
  const evidence=seen.at(-1).messages.filter(m=>m.role==='tool').map(m=>m.content);
  assert.match(evidence[1],/Example/);assert.match(evidence[3],/a\.example/);assert.match(evidence[3],/b\.example/);assert.match(evidence[4],/Next/);
  assert.match(r.text,/"s":"bai"/);assert.match(r.text,/two local documents/);
  const state=(await app.req('GET','/api/browser/state',{token})).json;
  assert.equal(state.tabs.length,2);assert.deepEqual(state.activity.map(row=>[row.op,row.status]),plan.map(([name])=>[name.slice(8),'done']));
});

test('stop interrupts long input between chunks; no submit after stop',async t=>{
 const {ai,input,open,pages}=setup(t);await open();let typed='',keys=[];
 pages[0].focus=async()=>{};
 pages[0].keyboard={down:async()=>{},up:async()=>{},press:async k=>keys.push(k),type:async part=>{typed+=part;await input('halt');}};
 const r=await ai('type',{ref:2,text:'я'.repeat(23)+'🌿'+ 'x'.repeat(90),submit:true});
 assert.equal(r.errorKind,'stopped');assert.equal(typed,'я'.repeat(23)+'🌿');assert(!keys.includes('Enter'));
});
test('journal rolls over at 40 and is discarded when closing the session',async t=>{
 const {ai,input,open,status}=setup(t);await open();for(let i=0;i<42;i++)await ai('tabs');
 assert.equal(status().activity.length,40);assert.equal(status().activity[0].seq,4);
 await input('close');await input('start');assert.deepEqual(status().activity,[]);
});
