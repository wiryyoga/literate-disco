'use strict';
// Real UI and NDJSON parser, deterministic local stream instead of a paid provider.
const {copyApp,seed,startServer,rm}=require('../test/helpers');
const assert=require('node:assert/strict'),pp=require('puppeteer-core');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const d=copyApp(),errors=[];let app,b;
 try{
  seed(d);
  require('fs').writeFileSync(d+'/data/models.json',JSON.stringify([{id:'111111111111',name:'Claude',modelId:'claude-test',baseUrl:'http://127.0.0.1:1/v1',apiKey:'dummy-test-only',weight:1,plans:['free','pro']} ]));
  app=await startServer(d,{AGENT_CHECK:'off',PROBE_MODELS:'off'});
  b=await pp.launch({executablePath:process.env.CHROME_BIN,headless:true,args:process.env.CHROMIUM_SERVERLESS?[...require('@sparticuz/chromium').args.filter(x=>!x.startsWith('--use-')),'--disable-gpu','--disable-dev-shm-usage']:[]});
  await b.defaultBrowserContext().setCookie({name:'premier_session',value:'tok1',url:app.base});
  const width=Number(process.env.SCREEN||1320),mobile=width<500,lang=width===320?'en':'ru';
  const p=(await b.pages())[0]||await b.newPage();p.setDefaultTimeout(12000);
  p.on('pageerror',e=>{console.error('PAGE',e.message);errors.push(e.message);});
  await p.setRequestInterception(true);p.on('request',r=>r.url().startsWith(app.base+'/')||/^(blob:|data:)/.test(r.url())?r.continue():r.abort());
  await p.setViewport({width,height:mobile?735:840,isMobile:mobile,hasTouch:mobile});
  await p.goto(app.base+'/chat?lang='+lang,{waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>typeof curModel==='function'&&curModel()&&typeof send==='function');await sleep(750);
  await p.evaluate(()=>{
   const real=window.fetch.bind(window);
   window.fetch=(u,...args)=>{
    if(u!=='/api/chat'&&!String(u).startsWith('/api/chat/resume?'))return real(u,...args);
    const body=new ReadableStream({start(controller){window.emit=event=>controller.enqueue(new TextEncoder().encode(JSON.stringify(event)+'\n'));}});
    return Promise.resolve(new Response(body,{headers:{'Content-Type':'application/x-ndjson'}}));
   };
   const c={id:uid(),title:'Scroll check',msgs:Array.from({length:24},(_,i)=>({id:uid(),r:i%2?'a':'u',t:`Message ${i+1} — `+'Earlier message. '.repeat(7)}))};
   S.chats.unshift(c);S.cur=c.id;render();$('q').value='Start';send('Start');
  });
  await p.waitForFunction(()=>!!window.emit);
  const event=async o=>{await p.evaluate(o=>window.emit(o),o);await sleep(180);};
  const state=()=>p.evaluate(()=>{const el=$('chat');return {top:el.scrollTop,gap:el.scrollHeight-el.scrollTop-el.clientHeight,button:!!document.querySelector('.cv-down:not([hidden])'),lang:document.documentElement.lang};});
  const end=async name=>{const x=await state();assert(x.gap<=1,name+' '+JSON.stringify(x));};
  const stays=async (saved,name)=>{const x=await state();assert(Math.abs(saved.top-x.top)<2,`${name}: expected ${saved.top}, got ${JSON.stringify(x)}`);};
  const done=()=>p.waitForFunction(()=>!busyMap.has(S.cur));
  const jump=async()=>{await p.waitForSelector('.cv-down',{visible:true});if(mobile)await p.tap('.cv-down');else await p.click('.cv-down');await sleep(480);await end('jump');};
  await event({t:'First line.\n\n'});await end('start');
  const box=await p.$eval('#chat',c=>{const r=c.getBoundingClientRect();return {x:Math.round(r.left+r.width*.48),y:Math.round(r.top+r.height*.33)};});
  if(!mobile){await p.mouse.move(box.x,box.y);await p.mouse.wheel({deltaY:-24});}
  else{
   const cdp=await p.createCDPSession();const touch=(type,dy)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:dy==null?[]:[{x:box.x,y:box.y+dy}]});
   await touch('touchStart',0);for(let i=1;i<=9;i++){await touch('touchMove',i*10);await sleep(35);}await sleep(180);await touch('touchEnd');
  }
  await sleep(300);const up=await state();console.log('input',width,up);assert.equal(up.lang,lang);assert(up.gap>1&&up.top>0);if(!mobile)assert(up.gap<80);
  await event({t:'Second line.\n\n'});await stays(up,'small scroll + text');
  await event({s:'search',q:'Premier'});await stays(up,'search');
  assert((await state()).button);await jump();
  await event({t:'\n\nNext.\n\n'.repeat(5)});await sleep(300);await end('following');
  const raced=await p.evaluate(()=>{const el=$('chat');el.scrollTop-=15;const pos=el.scrollTop;toBottom();return pos===el.scrollTop;});assert(raced,'tool in same tick as scroll');
  await p.evaluate(()=>{$('chat').scrollTop-=565;});await sleep(80);const read=await state();assert(read.gap>=550);
  for(const o of [{s:'waiting',ms:250},{ag:{cid:'op1',name:'computer_list',args:{path:'project'}}},{agres:{cid:'op1',state:'ok',out:'file.txt'}},{cfiles:{files:[{path:'project/file.txt',name:'file.txt',size:5}]}},{t:'\n\nMore output.\n\n'.repeat(4)}]){await event(o);await stays(read,Object.keys(o)[0]);}
  await p.evaluate(()=>{$('chat').scrollTop=$('chat').scrollHeight;});await sleep(80);await event({s:'read',q:'https://example.org/'});await end('manual return');
  await p.evaluate(()=>{$('chat').scrollTop-=380;});await sleep(100);const last=await state();await event({t:'\n\nFinal.'});await event({fin:true});await done();await stays(last,'finish');
  await p.evaluate(()=>{window.emit=null;const c=cur(),m={id:uid(),r:'a',t:'',pendingGen:Date.now()};c.msgs.push(m);stream(c,m,true);});
  await p.waitForFunction(()=>!!window.emit);await event({t:'Resuming.'});await stays(last,'resume');await event({fin:true});await done();await stays(last,'resume finish');
  await p.evaluate(()=>{window.emit=null;$('q').value='Next';send('Next');});await p.waitForFunction(()=>!!window.emit);await event({t:'Fresh answer.'});await end('new send');await event({fin:true});await done();await end('final footer');
  assert.deepEqual(errors,[]);console.log('PASS scroll',width,lang,mobile?'touch':'wheel');
 }finally{await b?.close();await app?.stop();rm(d);}
})().catch(e=>{console.error(e);process.exitCode=1;});
