'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {serve,policy}=require('../browser-live');
const {create,inspectScript,observeScript}=require('../browser-session');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function sourceFor(t){
 const cdp=new EventEmitter(), calls=[];
 cdp.send=async(op,args)=>{calls.push([op,args]);};cdp.detach=async()=>{cdp.done=true;};
 const messages=[],ws=new EventEmitter();
 ws.send=b=>{messages.push(b);return !ws.busy;};ws.close=code=>{ws.code=code;};
 const page={createCDPSession:async()=>cdp,screenshot:async()=>Buffer.from('still')};
 const src={page,valid:()=>!src.invalid,state:()=>({active:'a',hold:true}),activity:()=>({hold:true}),subscribe(fn){src.cursor=fn;return ()=>{src.cursor=null;};}};
 const uid=t.name;
 const stop=serve({uid,source:src,ws,authorize:()=>!src.denied,mode:'auto',width:640});t.after(stop);
 return {src,ws,cdp,calls,messages,frames:()=>messages.filter(Buffer.isBuffer).map(v=>v.toString()),send:b=>cdp.emit('Page.screencastFrame',{sessionId:1,data:Buffer.from(b).toString('base64')})};
}
test('Live policy reduces bandwidth on slow links, caps background and AI activity',()=>{
 assert.deepEqual(policy('auto',10,true,false),{fps:25,quality:64});
 assert.deepEqual(policy('auto',120,true,false),{fps:10,quality:44});
 assert.equal(policy('high',0,false,true).fps,10);assert.equal(policy('eco',0,false,false).fps,2);
 assert.equal(policy('eco',0,true,false).fps,12);assert.equal(policy('balanced',0,true,false).fps,20);
});
test('Live waits for decode, skips duplicates, keeps only the newest pending frame',async t=>{
 const f=sourceFor(t);await sleep(5);assert.equal(f.calls[0][1].maxWidth,640);assert.equal(f.calls[0][1].maxHeight,400);
 f.send('A');f.send('B');f.send('C');await sleep(80);assert.deepEqual(f.frames(),['A']);
 f.ws.emit('message','1');await sleep(40);assert.deepEqual(f.frames(),['A','C']);
 f.ws.emit('message','2');f.send('C');await sleep(65);assert.deepEqual(f.frames(),['A','C']);
 assert.equal(f.calls.filter(([k])=>k==='Page.screencastFrameAck').length,4);
});
test('Live handles socket backpressure and separates cursor events',async t=>{
 const f=sourceFor(t);await sleep(5);f.src.cursor({kind:'click',box:[10,20,30,40]});
 assert.equal(JSON.parse(f.messages.at(-1)).cursor.kind,'click');
 f.ws.busy=true;f.send('a');f.ws.emit('message','1');f.send('b');await sleep(80);assert.deepEqual(f.frames(),['a']);
 f.ws.busy=false;f.ws.emit('drain');assert.deepEqual(f.frames(),['a','b']);
});
test('Live ends when active page changes, detaches CDP and removes cursor subscriber',async t=>{
 const f=sourceFor(t);await sleep(5);f.src.invalid=true;f.send('old page');assert.deepEqual(f.frames(),[]);
 assert.equal(f.ws.code,4001);assert.equal(f.src.cursor,null);assert.equal(f.cdp.done,true);
});
test('Live rechecks authorization even while the document is static',async t=>{
 const f=sourceFor(t);await sleep(5);f.src.denied=true;await sleep(550);assert.equal(f.ws.code,4003);assert.equal(f.cdp.done,true);
});
test('Live rejects commands: only the expected frame acknowledgement is accepted',async t=>{
 const f=sourceFor(t);await sleep(5);f.send('image');f.ws.emit('message','click');assert.equal(f.ws.code,1008);
});
function app(t){
 const calls=[],p=new EventEmitter();let address='about:blank';
 Object.assign(p,{url:()=>address,mainFrame:()=>p,title:async()=>'Test',goto:async url=>{address=url;p.emit('framenavigated',p);},screenshot:async()=>Buffer.from('test'),
 evaluate:async(fn,n)=>fn===observeScript?{items:[],text:'Test'}:fn===inspectScript?{box:[-2,10,52,24],field:true,secret:n===3,label:n===2?'Buy':'Open'}:null,
 mouse:{move:async(x,y)=>{calls.push(['move',x,y]);},down:async()=>calls.push('down'),up:async()=>calls.push('up'),wheel:async v=>calls.push(v)},click:async()=>calls.push('click'),keyboard:{up:async()=>{},down:async()=>{},press:async()=>{},type:async()=>{}},focus:async()=>{}});
 const s=create({browser:{openPage:async()=>({page:p,close:async()=>{}}),allowed:()=>true},settleMs:0});t.after(()=>s.closeAll());
 const state=()=>s.status('x'),input=(type,params={})=>s.input('x',{type,tab:state().active,doc:state().doc,revision:state().revision,...params});
 const lease=()=>s.live('x',state().active,state().revision,state().doc);
 return {calls,p,s,lease,state,input,open:()=>s.act('x','browser_open',{url:'https://a.example/'})};
}
test('Real act path emits only geometry and public branding, not typed text or declined actions',async t=>{
 const a=app(t);await a.open();const events=[],off=a.lease().subscribe(e=>events.push(e));
 const opts={brand:'claude',display:'Claude',confirm:async()=>'declined'};
 await a.s.act('x','browser_click',{ref:2},opts);
 await a.s.act('x','browser_type',{ref:3,text:'do not send'},opts);assert.equal(events.length,0);
 await a.s.act('x','browser_type',{ref:1,text:'hello'},opts);
 await a.s.act('x','browser_click',{ref:1},opts);off();
 assert.deepEqual(events,['type','click'].map(kind=>({kind,box:[0,10,50,24],brand:'claude',label:'Claude'})));
});
test('Motion requires manual control, clamps coordinates and releases the pointer',async t=>{
 const a=app(t);await a.open();const lease=a.lease();await assert.rejects(a.input('hover'),/управление/);
 await a.input('hold',{on:true});assert.equal(lease.valid(),false);await a.input('drag',{x:-1,y:300,toX:2000,toY:90});
 assert.deepEqual(a.calls,[['move',0,300],'down',['move',1279,90],'up']);
 await a.input('scroll',{dx:333,dy:6000});assert.deepEqual(a.calls.at(-1),{deltaX:333,deltaY:4000});
 const old=a.state();await a.input('navigate',{url:'https://a.example/next'});
 await assert.rejects(a.input('hover',{doc:old.doc}),/Вкладка/);
 assert.equal(a.s.live('y',old.active,old.revision,old.doc),null);
});
test('Drag releases button if a browser adapter reports a movement error',async t=>{
 const a=app(t);await a.open();await a.input('hold',{on:true});a.p.mouse.move=async(x,y,opts)=>{if(opts)throw Error('movement failed');};
 await assert.rejects(a.input('drag',{x:50,y:50,toX:100,toY:100}),/movement failed/);assert.equal(a.calls.at(-1),'up');
});


test('Cursor backpressure queues only the latest image until drain',async t=>{
 const f=sourceFor(t);await sleep(5);f.ws.busy=true;
 f.src.cursor({kind:'click',box:[1,2,3,4]});f.send('a');f.send('b');
 assert.deepEqual(f.frames(),[]);f.ws.busy=false;f.ws.emit('drain');assert.deepEqual(f.frames(),['b']);
});
test('Idle refines a static page once without repeating duplicate frames',async t=>{
 const f=sourceFor(t);await sleep(5);f.send('motion');f.ws.emit('message','1');
 await sleep(800);assert.deepEqual(f.frames(),['motion','still']);f.ws.emit('message','2');
 f.send('motion');await sleep(70);assert.deepEqual(f.frames(),['motion','still']);
});
