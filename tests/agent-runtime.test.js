'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs');
const {copyApp,seed,startServer,rm}=require('../test/helpers');
const {compact,profiles}=require('../agent-runtime');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function wait(fn){for(let i=0;i<120;i++){const v=await fn();if(v)return v;await sleep(45);}throw Error('Runtime timeout');}
const call=(name,args)=>({tool_calls:[{index:0,id:'c1',type:'function',function:{name,arguments:JSON.stringify(args)}}]});
async function boot(t,texts,handler,cloud='off',env={}){
 const dir=copyApp(),seen=[],held=[];let app;
 seed(dir,{users:['a','b'].map(id=>({id,login:'user'+id,plan:'pro',until:Date.now()+1e10})),sessions:{one:'a',two:'b'}});
 const mock=http.createServer(async(req,res)=>{let str='';for await(const c of req)str+=c;const b=JSON.parse(str);if(!b.stream)return res.end(JSON.stringify({choices:[{message:{content:'ok'}}]}));seen.push(b);
 const send=(delta,finish_reason=delta.tool_calls?'tool_calls':'stop',end=true)=>{if(!res.headersSent)res.writeHead(200,{'Content-Type':'text/event-stream'});res.write('data: '+JSON.stringify({choices:[{delta,finish_reason}]})+'\n\n');if(end)res.end('data: [DONE]\n\n');};if(handler)handler(seen.length,send,held,res);else send({content:'Answer '+seen.length});});
 await new Promise(r=>mock.listen(0,'127.0.0.1',r));t.after(async()=>{mock.closeAllConnections();mock.close();if(app)await app.stop();rm(dir);});
 fs.writeFileSync(dir+'/data/models.json',JSON.stringify([{id:'m',name:'Mock',modelId:'mock',baseUrl:`http://127.0.0.1:${mock.address().port}`,apiKey:'dummy',weight:1}]));fs.writeFileSync(dir+'/data/settings.json',JSON.stringify({browser:false,selfcheck:false,code:false}));
 const restart=async()=>{if(app){await app.crash();app=null;}app=await startServer(dir,{CLOUD_RUNNER:'local',PROBE_MODELS:'off',...env});};await restart();
 const post=(path,body,token='one')=>app.req('POST','/api/'+path,{body,token});const cid='q1',settings=JSON.stringify(['m',null,1,'agent',{cloudMode:cloud},false,'']);
 const q=(op,data={})=>post('chat/queue',{op,cid,...data});const rpc=(op,data={},token)=>post('chat/runtime',{op,cid,...data},token);
 assert.equal((await post('sync',{base:0,put:[{id:cid,title:'Demo',msgs:[{id:'a0',r:'a',t:'Context'}]}]})).status,200);
 let rev='';for(const text of texts)rev=(await q('add',{rev,text,profile:settings})).json.rev;
 const options={settings,tail:'a0',model:'m',profile:'quick',rev};const quote=await rpc('quote',options);assert.equal(quote.status,200,quote.text);
 const start=(cap=6,over={})=>rpc('start',{...options,cap,confirm:quote.json,...over});
 const status=async()=> (await rpc('status')).json;
 const msgs=async()=> (await app.req('GET','/api/sync',{token:'one'})).json.chats[0]?.data?.msgs;
 const end=()=>wait(async()=>{const x=await status();return x&&!x.live&&x.run;});
 return {q,rpc,start,status,end,msgs,restart,seen,held,options,quote:quote.json,log:()=>app.log(),post};
}
test('compact whole rounds only; original instruction, clarification, plan and matched tool results survive',()=>{
 const a=[{role:'user',content:'Original'}];for(let i=0;i<8;i++){a.push({role:'assistant',tool_calls:[{id:i}]},{role:'tool',tool_call_id:i,content:'x'.repeat(1500)});if(i===1)a.push({role:'user',content:'Clarify'});}
 assert(compact(a,1,{items:[{id:1,status:'running',text:'Plan item'}]},400)>0);assert.equal(a[0].content,'Original');assert.match(a[1].content,/Plan item/);assert.equal(a[2].content,'Clarify');assert.deepEqual(a.filter(x=>x.role==='tool').map(x=>x.tool_call_id),[5,6,7]);assert.deepEqual(a.filter(x=>x.tool_calls).map(x=>x.tool_calls[0].id),[5,6,7]);
});
test('HTTP: explicit quote, owner, price, stale revision, budget and group of two complete once',async t=>{
 const f=await boot(t,['First','Second']);assert.equal((await f.rpc('status',{},null)).status,401);assert.equal((await f.rpc('status',{},'two')).json.run,null);
 for(const [profile,[mins,max]] of Object.entries(profiles)){const r=await f.rpc('quote',{...f.options,profile});assert.equal(r.json.mins,mins);assert.equal(r.json.max,max);}
 for(const d of [{cap:16},{cap:1},{cap:3.5},{confirm:null},{confirm:{...f.quote,unit:{value:0}}},{rev:'bad'},{tail:'bad'},{settings:'different'}])assert.equal((await f.start(4,d)).status,409);
 assert.equal(f.seen.length,0);const starts=await Promise.all([f.start(),f.start()]);assert.deepEqual(starts.map(x=>x.status).sort(),[200,409]);const run=await f.end();assert.equal(run.state,'done',JSON.stringify([run,f.log().slice(-900)]));assert.equal(run.done,2);assert.equal(run.used,2);assert.equal(f.seen.length,2);assert(!f.seen[0].tools);assert.equal(f.seen[1].messages.at(-2).content,'Answer 1');assert.deepEqual((await f.msgs()).map(x=>x.t),['Context','First','Answer 1','Second','Answer 2']);assert.equal((await f.q('list')).json.items.length,0);
 await f.restart();assert.equal((await f.status()).run.state,'done');assert.equal((await f.msgs()).at(-1).t,'Answer 2');assert.equal(f.seen.length,2);
});
test('HTTP: stop waits for no next call, queue locked, other user cannot stop',async t=>{
 const f=await boot(t,['Wait','Unsent'],(n,send,held)=>held.push(send));const id=(await f.start()).json.run.run;await wait(()=>f.held[0]);const q=(await f.q('list')).json;assert.equal(q.items.length,1);assert.equal((await f.q('remove',{rev:q.rev,id:q.items[0].id})).status,409);assert.equal((await f.rpc('stop',{run:id},'two')).status,409);assert.equal((await f.rpc('stop',{run:id})).status,200);assert.equal((await f.end()).state,'stopped');assert.equal(f.seen.length,1);assert.equal((await f.q('list')).json.items[0].text,'Unsent');
});
test('HTTP: crash recovery restores journaled text without re-dispatching the task or next message',async t=>{
 const f=await boot(t,['Wait','Keep'],(n,send)=>send({content:'Persisted '.repeat(100)},null,false));await f.start();await wait(()=>f.seen.length);await sleep(650);await f.restart();assert.equal((await f.status()).run.state,'interrupted');const a=(await f.msgs()).at(-1);assert(a.runtimeDone&&a.err);assert.match(a.t,/Persisted/);assert.equal((await f.q('list')).json.items.length,1);assert.equal(f.seen.length,1);
});
test('HTTP: length continuation shares budget, text retained, no new task',async t=>{
 const f=await boot(t,['Continue'],(n,send)=>send({content:n===1?'Part A':'Part B'},n===1?'length':'stop'));await f.start(2);const s=await f.end();assert.equal(s.state,'done',JSON.stringify([s,await f.msgs()]));assert.equal(s.used,2);assert.equal((await f.msgs()).length,3);assert.match((await f.msgs()).at(-1).t,/Part A[\s\S]*Part B/);
});
test('HTTP: exhausted budget keeps following item pending',async t=>{
 const f=await boot(t,['Continue','Leave'],(n,send)=>send({content:'part '+n},n===1?'length':'stop'));await f.start(2);const s=await f.end();assert.equal(s.state,'limit');assert.equal(s.used,2);assert.equal(s.done,1);assert.equal((await f.q('list')).json.items[0].text,'Leave');
});
test('HTTP: failed provider connection counts as an attempt; no retry beyond budget',async t=>{
 const f=await boot(t,['Test'],(n,send,held,res)=>res.destroy());await f.start(1);const s=await f.end();assert.equal(s.used,1);assert.equal(f.seen.length,1);assert.notEqual(s.state,'done');
});
test('HTTP: cloud work goes beyond interactive rounds, keeps timeline and excludes publish, delete and paid extras',async t=>{
 const f=await boot(t,['List files'],(n,send)=>send(n<=5?call('computer_mkdir',{path:'~/task-'+n}):{content:'Listed'}),'on',{AGENT_ROUNDS:'5'});await f.start(8);const run=await f.end();const m=(await f.msgs()).at(-1);assert.equal(run.state,'done',JSON.stringify([run,m,f.log().slice(-300)]));const names=f.seen[0].tools.map(x=>x.function.name);assert(names.includes('computer_list'));assert(!names.some(x=>/delete|publish|generate_image|search|browser_|remember/.test(x)));assert.equal(run.used,6);assert.equal(m.timeline.length,5);assert.equal(m.timeline[0].status,'completed');
});

test('HTTP: repeat loop stops, another queued request does not run',async t=>{
 const f=await boot(t,['List','Hold'],(n,send)=>send(call('computer_list',{path:'~',depth:1})),'on');await f.start(8);const run=await f.end();assert.equal(run.state,'review');assert.equal(run.used,3);assert.equal((await f.msgs()).at(-1).diag.outcome,'no_progress');assert.equal((await f.q('list')).json.items.length,1);
});
test('HTTP: check trusted queue snapshot, model profile, limits and shared budget after a tool',async t=>{
 const f=await boot(t,['First','Other'],(n,send)=>send(n===1?call('computer_list',{path:'~'}):{content:'Done'}),'on');const first=(await f.q('list')).json.items[0];await f.start(2);const run=await f.end();assert.equal(run.state,'limit');assert.equal(run.used,2);assert.equal(f.seen.length,2);assert(!f.seen[1].tools);assert.equal((await f.q('list')).json.items.length,1);assert.equal((await f.msgs()).at(-1).id,first.id);
});

test('HTTP: one follow-up for an open plan, no fabricated completion or automatic next item',async t=>{
 const f=await boot(t,['Plan','Leave'],(n,send)=>send(n===1?call('plan_create',{title:'Review',items:[{text:'Read',kind:'read'},{text:'Save',kind:'change'}]}):{content:'Partial '+n}),'on');
 await f.start(7);const s=await f.end();assert.equal(s.state,'review');assert.equal(s.used,3);assert.equal(f.seen.length,3);assert.match(f.seen[2].messages.at(-1).content,/незавершённый план/);assert.equal((await f.msgs()).at(-1).workPlan.items[0].status,'review');assert.equal((await f.q('list')).json.items.length,1);
});
test('HTTP: editing the approved chat invalidates preflight even with identical last message id',async t=>{
 const f=await boot(t,['Test']);const r=await f.post('sync',{base:1,put:[{id:'q1',msgs:[{id:'a0',r:'a',t:'Different context'}]}]});assert.equal(r.status,200);assert.equal((await f.start()).status,409);assert.equal(f.seen.length,0);assert.equal((await f.q('list')).json.items.length,1);
});
