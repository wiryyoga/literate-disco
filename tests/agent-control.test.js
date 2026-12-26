'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs');
const {copyApp,seed,startServer,rm}=require('../test/helpers');
const control=require('../agent-control');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function fresh(){const d=copyApp();seed(d,{users:['a','b'].map(id=>({id,login:'user'+id,plan:'pro',until:Date.now()+1e10})),sessions:{one:'a',two:'b'}});return d;}
function fixture(t){const d=fresh(),s=require(d+'/db');t.after(()=>{s.db.close();rm(d);});const q=control.queue(s);let rev='';const edit=(op,text,id)=>{const state=q.edit('a',{cid:'c',op,rev,text,id,profile:'xyz'});rev=state.rev;return state;};return {s,q,edit};}
test('queue: scoped, ordered, editable, versioned, cleared with chat',t=>{
 const {s,q,edit}=fixture(t);s.chats.write('a',0,{put:[{id:'c',msgs:[]}]});const a=edit('add',' one '),b=edit('add','two'),id=b.items[1].id;
 assert.equal(q.read('b','c').items.length,0);assert.equal(q.read('a','other').items.length,0);
 assert.throws(()=>q.edit('a',{op:'remove',cid:'c',rev:a.rev,id}));assert.equal(edit('up','',id).items[0].text,'two');assert.equal(edit('edit','three',id).items[0].text,'three');assert.equal(edit('down','',id).items[1].text,'three');assert.equal(edit('remove','',id).items.length,1);
 s.chats.write('a',1,{del:['c']});assert.equal(q.read('a','c').items.length,0);
});
test('queue bounds, user cleanup',t=>{const {s,q,edit}=fixture(t);assert.throws(()=>edit('add',' '));assert.throws(()=>edit('add','x'.repeat(4001)));for(let i=0;i<10;i++)edit('add',String(i));assert.throws(()=>edit('add','full'));s.users.remove('a');assert.equal(q.read('a','c').items.length,0);});
test('queue: failed task start rolls back; successful head cannot be consumed twice',t=>{
 const {s,q,edit}=fixture(t);const a=edit('add','one'),mid=a.items[0].id,body={mid,queue:{cid:'c',id:mid,rev:a.rev},messages:[{role:'user',content:'one'}]};
 assert.throws(()=>q.start('a',body,()=>{s.tasks.start('a','t',mid);throw Error('failure');}));assert.equal(s.tasks.get('a','t'),null);assert.deepEqual(q.read('a','c'),a);
 assert.throws(()=>q.head('b',body));assert.throws(()=>q.head('a',{...body,messages:[{role:'user',content:'two'}]}));q.start('a',body,()=>s.tasks.start('a','t',mid));assert.throws(()=>q.start('a',body,()=>assert.fail()));assert.equal(q.read('a','c').items.length,0);
});
test('pause is cooperative, no duplicate instructions or leaked control state',async()=>{
 const ac=new AbortController(),out=[],session=control.session(ac.signal,e=>out.push(e.control),()=>ac.abort());
 const note={op:'note',id:'1',text:'Mobile'};assert(session.command(note));assert(session.command(note));assert(!session.command({...note,text:'Other'}));assert(!session.command({...note,id:'2',text:''}));assert(session.command({op:'pause'}));let passed=false;const w=session.boundary().then(()=>passed=true);await sleep(20);assert.equal(passed,false);assert.equal(out.at(-1).phase,'paused');assert(session.command({op:'resume'}));await w;assert(passed);
 const convo=[];session.deliver(convo);session.deliver(convo);assert.equal(convo.length,1);assert.equal(convo[0].role,'user');assert.match(convo[0].content,/Mobile/);session.close();assert(!session.command(note));
});
for(const expiry of [true,false])test('paused session exits on '+(expiry?'expiry':'stop'),async()=>{
 const ac=new AbortController(),events=[],s=control.session(ac.signal,x=>events.push(x.control),()=>ac.abort(),30);s.command({op:'pause'});s.command({op:'note',id:'n',text:'Later'});const waiting=assert.rejects(s.boundary(),{name:'AbortError'});if(!expiry)ac.abort();await sleep(55);await waiting;s.close();assert.deepEqual(events.at(-1).unused,['n']);assert.equal(!!events.find(e=>e.expired),expiry);
});
async function setup(t){
 const d=fresh(),seen=[],held=[];let app;
 const mock=http.createServer(async(req,res)=>{let str='';for await(const c of req)str+=c;const b=JSON.parse(str);if(!b.stream)return res.end(JSON.stringify({choices:[{message:{content:'ok'}}]}));seen.push(b);
 const send=delta=>{res.writeHead(200,{'Content-Type':'text/event-stream'});res.end('data: '+JSON.stringify({choices:[{delta,finish_reason:delta.tool_calls?'tool_calls':'stop'}]})+'\n\ndata: [DONE]\n\n');};
 if(seen.length===1&&b.messages.at(-1).content==='Wait here')held.push(send);else send({content:'Success'});});
 await new Promise(r=>mock.listen(0,'127.0.0.1',r));t.after(async()=>{mock.closeAllConnections();mock.close();if(app)await app.stop();rm(d);});
 fs.writeFileSync(d+'/data/models.json',JSON.stringify([{id:'m',name:'Mock',modelId:'mock',baseUrl:`http://127.0.0.1:${mock.address().port}`,apiKey:'dummy'}]));fs.writeFileSync(d+'/data/settings.json',JSON.stringify({provider:'duckduckgo',browser:false,selfcheck:false,code:false}));
 async function restart(){if(app)await app.stop();app=await startServer(d,{CLOUD_RUNNER:'local',PROBE_MODELS:'off'});}
 await restart();const post=(suffix,body,token='one')=>app.req('POST','/api/chat'+suffix,{body,token});return {post,restart,seen,held,app};
}
const chat=(mid,content)=>({model:'m',mid,control:1,planner:1,timeline:1,cloud:true,messages:[{role:'user',content}]});
test('HTTP: queue survives restart, unique dispatch, chat/assistant remove computer tools',{timeout:30000},async t=>{
 const {post,restart,seen}=await setup(t);const add={op:'add',cid:'c',rev:'',text:'Ask',profile:'test'};
 assert.equal((await post('/queue',add,null)).status,401);const row=(await post('/queue',add)).json;assert(row.rev);await restart();assert.deepEqual((await post('/queue',{cid:'c',op:'list'})).json,row);
 const id=row.items[0].id,b={...chat(id,'Ask'),runMode:'chat',queue:{id,cid:'c',rev:row.rev}};
 assert.equal((await post('',{...b,model:'missing'})).status,400);const results=await Promise.all([post('',b),post('',b)]);assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);assert.equal(seen.length,1);assert(!seen[0].tools);assert.equal((await post('/queue',{cid:'c',op:'list'})).json.items.length,0);
 assert.equal((await post('',{...chat('second','Ask'),runMode:'assistant'})).status,200);assert(!(seen.at(-1).tools||[]).some(t=>t.function.name.startsWith('computer_')));
});
for(const stop of [false,true])test('HTTP: active task ownership, pause and '+(stop?'stop':'redirect before stale write'),{timeout:25000},async t=>{
 const {app,post,held,seen}=await setup(t);const mid='live';const result=post('',chat(mid,'Wait here'));
 for(let i=0;i<100&&!held.length;i++)await sleep(50);assert(held.length,app.log().slice(-450));
 const stream=await fetch(app.base+'/api/chat/resume?g=live&from=0',{headers:{Cookie:'premier_session=one'}});const taskId=stream.headers.get('x-premier-task-id');assert(taskId);const reader=stream.body.getReader(),decoder=new TextDecoder();let log='';
 const cmd=(op,token)=>post('/control',{op,taskId,mid,id:'note1',text:'Use blue'},token);
 assert.equal((await cmd('pause','two')).status,404);assert.equal((await cmd('pause')).status,200);
 held[0]({tool_calls:[{index:0,id:'x',type:'function',function:{name:'computer_write',arguments:JSON.stringify({path:'~/stale.txt',content:'old'})}}]});
 while(!log.includes('"paused"')){const r=await reader.read();if(r.done)break;log+=decoder.decode(r.value);}assert.match(log,/paused/);assert.equal(seen.length,1);
 assert.equal((await cmd('note')).status,200);if(stop)assert((await post('/stop',{mid,taskId})).json.accepted);else assert.equal((await cmd('resume')).status,200);
 const r=await result;assert.equal(r.status,200);assert(!r.text.includes('"tool":"computer_write"'));assert.equal(seen.length,stop?1:2);if(!stop){assert.match(seen[1].messages.at(-1).content,/Use blue/);assert.equal(seen[1].messages.at(-2).tool_call_id,'x');}else assert.match(r.text,/cancelled/);assert.equal((await cmd('pause')).status,404);await reader.cancel();
});

test('queue: delete even if chat sync has not arrived yet',t=>{
 const {s,q,edit}=fixture(t);edit('add','draft before sync');s.chats.write('a',0,{del:['c']});assert.deepEqual(q.read('a','c').items,[]);assert.throws(()=>q.edit('a',{op:'add',cid:'c',rev:'',text:'late',profile:'p'}));
});
test('upgrade without queues preserves existing conversations and tasks; second open preserves pending messages',t=>{
 const d=fresh();let s=require(d+'/db');t.after(()=>{s.db.close();rm(d);});
 s.chats.write('a',0,{put:[{id:'c',msgs:[{r:'u',t:'Existing'}]}]});s.tasks.start('a','before','m0');s.tasks.record('a','before',{},'complete');
 const before=s.chats.since('a'),task=s.tasks.get('a','before');s.db.exec('DROP TRIGGER agent_queue_delete;DROP TRIGGER agent_queue_clear;DROP TRIGGER agent_queue_tombstone;DROP TABLE agent_queues;');
 for(let i=0;i<2;i++){
  s.db.close();delete require.cache[require.resolve(d+'/db')];s=require(d+'/db');assert.deepEqual(s.chats.since('a'),before);assert.deepEqual(s.tasks.get('a','before'),task);
  const q=control.queue(s);if(!i)q.edit('a',{op:'add',cid:'c',rev:'',profile:'v',text:'pending'});assert.equal(q.read('a','c').items[0].text,'pending');assert.deepEqual(s.db.prepare('PRAGMA foreign_key_check').all(),[]);
 }
});
test('HTTP: late note is explicitly unused, cannot create another round; closed control stays closed',{timeout:20000},async t=>{
 const {app,post,held,seen}=await setup(t);const mid='late';const result=post('',chat(mid,'Wait here'));
 for(let i=0;i<100&&!held.length;i++)await sleep(45);assert(held.length);
 const stream=await fetch(app.base+'/api/chat/resume?g=late&from=0',{headers:{Cookie:'premier_session=one'}});const taskId=stream.headers.get('x-premier-task-id');assert(taskId);
 const note={op:'note',id:'n',mid,taskId,text:'Later'};assert.equal((await post('/control',note)).status,200);held.shift()({content:'Final text'});
 const r=await result;assert.equal(r.status,200);assert.equal(seen.length,1);assert.match(r.text,/"unused":\["n"\]/);assert.doesNotMatch(r.text,/"sent":\[/);assert.match(await stream.text(),/"unused":\["n"\]/);
 assert.equal((await post('/control',note)).status,404);
});
test('HTTP: text only and web only remain restricted with agent options enabled',{timeout:20000},async t=>{
 const {post,seen}=await setup(t);const ask=runMode=>post('',{...chat('test-'+runMode,'Привет'),runMode,webMode:'on',cloudMode:'on',img:true,agent:true,agentAuto:true,agentFull:true,folder:{name:'Local'},code:true});
 assert.equal((await ask('unknown')).status,400);assert.equal(seen.length,0);
 assert.equal((await ask('chat')).status,200);assert(!seen[0].tools);
 assert.equal((await ask('assistant')).status,200);const names=seen[1].tools.map(t=>t.function.name);assert(names.includes('web_search'));assert(names.every(x=>['web_search','fetch_page','view_page'].includes(x)));
});
