'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs');
const {copyApp,seed,startServer,rm}=require('../test/helpers');
const ai=require('../agent-intelligence');
const entry='menu/index.html',steps=[{click:'#toggle',visible:'#menu'}];
const html='<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Menu</title><link rel="stylesheet" href="style.css"></head><body><main><h1>Morning coffee</h1><button id="toggle">Menu</button><section id="menu" hidden><h2>Our menu</h2><a href="order.html">Order now</a></section></main><script src="app.js"></script></body></html>';
const style=`body{background:#efe8dc;color:#194736;font:20px system-ui;margin:0}main{margin:42px auto;width:min(84%,720px)}main:before{content:'MORNING   /   07:00 — 20:00';font-size:12px;letter-spacing:.14em}h1{margin:40px 0;font:italic clamp(54px,11vw,102px)/1 Georgia,serif;letter-spacing:-.05em}button,a{display:inline-block;padding:14px 24px;background:#194736;color:white;border:none;border-radius:30px;font:inherit}section{margin-top:40px;border-top:1px solid #194736}h2{font:32px Georgia,serif}h2:after{display:block;margin:20px 0;font:16px/2 system-ui;content:'Espresso · Cappuccino · Latte'}`;
const js="document.querySelector('#toggle').onclick=()=>document.querySelector('#menu').hidden=false;";
function sample(broken=false){const files=new Map([['index.html',html],['style.css',style+(broken?'main{width:850px}':'')],['app.js',broken?'throw Error("bad");':js],['order.html',html.replace('Morning coffee','Order now').replace('<main>','<main id="order">')]]);return {url:'https://premier-check.invalid/index.html',resolve:u=>{const k=new URL(u).pathname.slice(1);return files.has(k)?{body:Buffer.from(files.get(k)),contentType:k.endsWith('.html')?'text/html':k.endsWith('.css')?'text/css':'application/javascript'}:null;}};}
const ready=!!process.env.CHROMIUM_PATH&&require('../browser').available();
test('schema: task paths and declarative steps only',()=>{
 assert.deepEqual(ai.spec({path:'~/'+entry,steps}),{entry,steps});assert.equal(ai.spec({path:'/home/premier/'+entry,steps:[]}).entry,entry);
 for(const path of ['../demo.html','/etc/x.html','a/.reserved/foo.html','https://foo.com','x.js'])assert.throws(()=>ai.spec({path,steps}));
 for(const bad of [[{click:'#toggle',visible:'#toggle'}],[{click:'body',visible:'.a',code:'return 1'}],Array(5).fill(steps[0]),null])assert.throws(()=>ai.spec({path:entry,steps:bad}));
});
test('snapshots are bounded and tied to registered task files and versions',t=>{
 const dir=copyApp();t.after(()=>rm(dir));const rows=[];for(const f of [entry,'menu/app.js','other/css.css','menu/.env','menu/server.sql']){
 const loc=dir+'/'+f;fs.mkdirSync(require('path').dirname(loc),{recursive:true});fs.writeFileSync(loc,'sample');const st=fs.statSync(loc,{bigint:true});rows.push({source:'cloud',locator:f,size:6,stamp:[st.dev,st.ino,st.size,st.mtimeNs,st.ctimeNs].join(':')});}
 const open=(u,p)=>({fd:fs.openSync(dir+p.slice(1),'r')});const snap=ai.snapshot('a',entry,rows,open);
 assert.equal(snap.resolve(snap.url).body.toString(),'sample');assert.equal(snap.resolve(new URL('app.js?x=2',snap.url)).body.length,6);
 for(const f of ['.env','server.sql','/other/css.css','https://example.org/app.js'])assert(!snap.resolve(new URL(f,snap.url)));
 assert.throws(()=>ai.snapshot('a',entry,[],open));fs.appendFileSync(dir+'/'+entry,'modified');assert.throws(()=>ai.snapshot('a',entry,rows,open));assert.throws(()=>ai.snapshot('a',entry,[{...rows[0],size:5e6}],open));
});
test('delivery flags missing, changed, empty and unconfirmed files, ignores code examples',()=>{
 const msg='[ok](computer:///home/premier/app.zip) [dup](computer:///home/premier/app.zip) [old](sandbox:/home/premier/file.txt) [bad](computer:///home/premier/gone.txt) [0](computer:///home/premier/empty.txt) ```[x](computer:///home/premier/code.txt)```';
 assert.deepEqual(ai.delivery(msg,'a',()=>null,['app.zip','file.txt','empty.txt'].map(locator=>({source:'cloud',locator})),[{available:true,size:31},{available:false,size:19},{available:true,size:0}]),{count:4,bad:3});
});
test('vision adapters omit missing images and cap input',()=>{
 assert.equal(ai.visual('hi',[]),'hi');assert.deepEqual(ai.visual('hi',['abc','d','e']).map(x=>x.type),['text','image_url','image_url']);
});
test('Chromium: real button and local navigation; pre-existing result is not a transition; stop', {skip:!ready,timeout:35000},async t=>{
 const b=require('../browser');t.after(()=>b.close());const sig=new AbortController();const snap=sample();
 const good=await ai.runPage(b,snap,[...steps,{click:'a',visible:'#order'}],false,sig.signal,false);assert.equal(good.metrics.done,2,JSON.stringify(good.metrics));assert.deepEqual(good.metrics.issues,[]);
 const initial=await ai.runPage(b,snap,[{click:'#toggle',visible:'main'}],false,sig.signal,false);assert(initial.metrics.issues.includes('already'));
 sig.abort();await assert.rejects(ai.runPage(b,snap,steps,true,sig.signal,false),{name:'AbortError'});
});
test('HTTP: actual cloud files, browser failure, provider sees measurements and JPEGs, fix, retest, links', {skip:!ready,timeout:80000},async t=>{
 const root=copyApp();seed(root,{users:[{id:'a',login:'usera',plan:'pro',until:Date.now()+1e10}],sessions:{one:'a'}});
 const write=(f,content)=>['computer_write',{path:'~/menu/'+f,content}],check=['project_check',{path:'~/'+entry,steps}];
 const plan=['plan_create',{title:'Меню',items:[{text:'Создать файлы',kind:'change'},{text:'Проверить открытие меню',kind:'browser'}]}];
 const done=id=>['plan_update',{id,status:'completed'}];
 const rounds=[[plan,write('index.html',html),write('app.js','throw Error("broken");'),write('style.css',style+'main{width:850px}')],[done(1),write('app.js',js),write('style.css',style)],[check,done(2)]];
 const seen=[];let app;const mock=http.createServer(async(req,res)=>{let str='';for await(const c of req)str+=c;const body=JSON.parse(str);if(!body.stream)return res.end(JSON.stringify({choices:[{message:{content:'ok'}}]}));const calls=rounds[seen.length];seen.push(body);const delta=calls?{tool_calls:calls.map(([name,args],index)=>({index,id:'t'+seen.length+'_'+index,type:'function',function:{name,arguments:JSON.stringify(args)}}))}:{content:'[HTML](computer:///home/premier/menu/index.html) [ZIP](computer:///home/premier/missing.zip)'};res.writeHead(200,{'Content-Type':'text/event-stream'});res.end('data: '+JSON.stringify({choices:[{delta,finish_reason:calls?'tool_calls':'stop'}]})+'\n\ndata: [DONE]\n\n');});
 await new Promise(r=>mock.listen(0,'127.0.0.1',r));t.after(async()=>{if(app)await app.stop();mock.closeAllConnections();mock.close();rm(root);});
 fs.writeFileSync(root+'/data/models.json',JSON.stringify([{id:'m',name:'Mock',vision:true,modelId:'mock',baseUrl:`http://127.0.0.1:${mock.address().port}`,apiKey:'dummy'}]));fs.writeFileSync(root+'/data/settings.json',JSON.stringify({browser:true,selfcheck:true,code:false,provider:'off'}));
 const env={CLOUD_RUNNER:'local',PROBE_MODELS:'off'};for(const key of ['NODE_PATH','LD_LIBRARY_PATH','CHROMIUM_PATH','BROWSER_NO_SANDBOX','TMPDIR','HOME'])if(process.env[key])env[key]=process.env[key];app=await startServer(root,env);
 const body={mid:'qa1',model:'m',cloud:true,timeline:1,planner:1,messages:[{role:'user',content:'Подготовь и проверь файлы проекта в облаке'}]};
 const r=await app.req('POST','/api/chat',{token:'one',body});assert.equal(r.status,200);
 const events=r.text.split('\n').filter(x=>x.startsWith('{')).map(x=>JSON.parse(x));const ts=events.filter(x=>x.tl).map(x=>x.tl),checks=ts.filter(x=>x.review);
 const plans=events.map(e=>e.workPlan).filter(Boolean);
 assert.deepEqual(plans.at(-1).items.map(x=>x.status),['completed','completed']);
 assert.equal(plans.at(-1).items[0].proof.tool,'computer_write');
 assert.equal(plans.at(-1).items[1].proof.tool,'project_check');
 assert.equal(plans.at(-1).items[1].proof.seq,checks.at(-1).seq);
 console.log('QA:',JSON.stringify(checks));
 assert(seen[0].tools.some(t=>t.function.name==='project_check'));assert.match(seen[0].messages[0].content,/AGENT INTELLIGENCE/);
 assert.equal(checks.length,3,JSON.stringify(events.filter(e=>e.e||e.s==='fail'||e.agres).slice(-5)).slice(-1160));assert(checks[0].review.rows[1].issues.includes('overflow'));assert(checks[0].review.rows[0].issues.includes('runtime'));
 assert.deepEqual(checks.map(c=>ts.find(t=>t.seq===c.seq&&t.durationMs!=null).status),['failed','completed','completed']);
 assert(checks[2].review.rows.every(x=>x.done===1&&!x.issues.length));assert.equal(ts.filter(t=>t.frame).length,6);
 for(const m of seen.slice(1))assert.equal(m.messages.flatMap(x=>Array.isArray(x.content)?x.content:[]).filter(x=>x.type==='image_url').length,2);
 assert.match(JSON.stringify(seen[1].messages),/overflow/);assert.deepEqual(ts.find(t=>t.files).files,{count:2,bad:1});assert.match(r.text,/не подтвердил/);
 if(process.env.QA_CAPTURE){
   const frames={};for(const x of ts.filter(t=>t.frame)){
     const image=await fetch(app.base+'/api/chat/frame?id='+x.frame.id,{headers:{Cookie:'premier_session=one'}});assert.equal(image.status,200);frames[x.frame.id]=Buffer.from(await image.arrayBuffer()).toString('base64');
   }
   fs.writeFileSync(process.env.QA_CAPTURE,JSON.stringify({ts,frames,plans}));
 }
 const no=await app.req('POST','/api/chat',{token:'one',body:{...body,mid:'qa2',selfcheck:false}});assert.equal(no.status,200);assert(!seen.at(-1).tools.some(t=>t.function.name==='project_check'));
 const opt=await app.req('POST','/api/chat',{token:'one',body:{...body,mid:'qa3',messages:[{role:'user',content:'Сохрани в облако, но не запускай проект.'}]}});assert.equal(opt.status,200);assert(!seen.at(-1).tools.some(t=>t.function.name==='project_check'));
});

test('opt-out and not confusing required tests with an opt-out',()=>{
 for(const s of ['не проверяй','Без запуска','do not run the demo',"don't test it"])assert(ai.skipCheck(s));
 assert(!ai.skipCheck('Открой и проверь сайт'));
});
test('Chromium: no false pass for missing styles, offline dependencies or controls that do not transition',{skip:!ready,timeout:30000},async t=>{
 const b=require('../browser');t.after(()=>b.close());const base=sample(),sig=new AbortController().signal;
 const snap={url:base.url,resolve:raw=>{const k=new URL(raw).pathname;if(k==='/style.css')return null;const f=base.resolve(raw);if(f&&k==='/index.html')return {...f,body:Buffer.from(html.replace('app.js','https://external.invalid/dependency.js'))};return f;}};
 const {metrics:r}=await ai.runPage(b,snap,steps,true,sig,false);assert(r.issues.includes('resource'));assert(r.issues.includes('offline'));assert(r.issues.includes('transition'));assert.equal(r.done,0);
});
