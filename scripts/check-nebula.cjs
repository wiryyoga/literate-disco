'use strict';
// Real UI and NDJSON parser, deterministic local stream instead of a paid provider.
const {copyApp,seed,startServer,rm}=require('../test/helpers');
const assert=require('node:assert/strict'),pp=require('puppeteer-core');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const d=copyApp(),errors=[];let app,b,images;
 try{
  seed(d);
  require('fs').writeFileSync(d+'/data/models.json',JSON.stringify([{id:'111111111111',name:'Claude',modelId:'claude-test',baseUrl:'http://127.0.0.1:1/v1',apiKey:'dummy-test-only',weight:1,plans:['free','pro']} ]));
  app=await startServer(d,{AGENT_CHECK:'off',PROBE_MODELS:'off'});
  b=await pp.launch({executablePath:process.env.CHROME_BIN,headless:true,args:process.env.CHROMIUM_SERVERLESS?[...require('@sparticuz/chromium').args.filter(x=>!x.startsWith('--use-')),'--disable-gpu','--disable-dev-shm-usage','--window-size=800,640']:[]});
  await b.defaultBrowserContext().setCookie({name:'premier_session',value:'tok1',url:app.base});
  const width=Number(process.env.SCREEN||1320),mobile=width<500,lang=width===320?'en':'ru';
  const p=(await b.pages())[0]||await b.newPage();p.setDefaultTimeout(20000);
  p.on('pageerror',e=>{console.error('PAGE',e.message);errors.push(e.message);});
  // Serve a slow PNG over HTTP; the chat service worker must not answer this request.
  let requested=0,released=false;
  const pending=new Set(),png=require('fs').readFileSync('public/core/nebula.png');
  function deliver(res){
    res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'public, max-age=3600'});res.end(png);
  }
  images=require('node:http').createServer((req,res)=>{
    if(req.url!=='/result.png'){res.writeHead(404);return res.end();}
    requested++;
    if(released)return deliver(res);
    pending.add(res);res.on('close',()=>pending.delete(res));
  });
  await new Promise(resolve=>images.listen(0,'127.0.0.1',resolve));
  const resultUrl=`http://127.0.0.1:${images.address().port}/result.png`;
  await p.setRequestInterception(true);p.on('request',r=>{
    if(r.url()===resultUrl||r.url()===resultUrl+'?failed'||r.url().startsWith(app.base+'/')||/^(blob:|data:)/.test(r.url()))return r.continue();
    return r.abort();
  });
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
   const c={id:uid(),title:'Premier Nebula',msgs:Array.from({length:12},(_,i)=>({id:uid(),r:i%2?'a':'u',t:`Message ${i+1} — `+'Earlier message. '.repeat(7)}))};
   S.chats.unshift(c);S.cur=c.id;render();$('q').value=document.documentElement.lang==='ru'?'Нарисуй космос':'Draw the universe';send($('q').value);
  });
  await p.waitForFunction(()=>!!window.emit);
  const event=async o=>{await p.evaluate(o=>window.emit(o),o);await sleep(180);};
  const done=()=>p.waitForFunction(()=>!busyMap.has(S.cur));
  await p.evaluate(light=>{document.documentElement.dataset.theme=light?'light':'dark';},width===320);
  await event({s:'image',q:lang==='ru'?'Солнечный свет в туманности':'Sunlight in the nebula'});
  const card='.gen.draw.nebula',sky=card+' canvas';
  await p.waitForSelector(sky,{visible:true});await sleep(730);
  await p.evaluate(()=>{window.oldSky=document.querySelector('.neb-sky');});
  const read=()=>p.$eval('.neb-sky',el=>el.toDataURL('image/jpeg',.8).slice(-3000));
  const snap=async()=>p.$eval('.gen.draw',el=>{
    const box=el.getBoundingClientRect(),cap=el.querySelector('figcaption'),c=cap.getBoundingClientRect(),t=cap.querySelector('[data-dtime]').getBoundingClientRect();
    const chat=document.getElementById('chat').getBoundingClientRect();
    return {theme:document.documentElement.dataset.theme,w:box.width,h:box.height,left:box.left,top:box.top,under:box.bottom-chat.bottom,cap:c.height,label:cap.innerText,gap:t.left-cap.querySelector('b').getBoundingClientRect().right,canvas:el.querySelector('canvas')?.width};
  });
  const layout=await snap(); console.log('Layout',width,layout);
  assert(layout.label.includes(lang==='ru'?'Рисую картинку':'Generating image'));
  assert(layout.left>=0&&layout.left+layout.w<=width+.5&&layout.under<=2&&Math.abs(layout.w-layout.h)<2&&layout.gap>1);
  const a=await read(); await sleep(430); assert.notEqual((await read())===a,true,'no motion');
  assert(await p.evaluate(async()=>{const img=new Image();img.src='/core/nebula.png?v=1';await img.decode();return img.naturalWidth>=700;}),'texture');
  assert(await p.evaluate(()=>{renderChat();return window.oldSky===document.querySelector('.neb-sky');}),'scene lost on render');
  await sleep(310);
  if(process.env.SHOTS){
    console.log('Shot',JSON.stringify(await snap()));
    const path=process.env.SHOTS+'/Nebula-';await p.screenshot({path:path+width+'.png'});

  }
  const change=async val=>p.evaluate(v=>{if(v)document.documentElement.dataset.coreMotion='reduce';else delete document.documentElement.dataset.coreMotion;},val);
  await change(true);await sleep(160);const paused=await read();await sleep(340);assert.equal((await read())===paused,true,'motion setting');
  await change(false);await sleep(300);assert.notEqual((await read())===paused,true,'not resumed');
  await p.evaluate(()=>{$('chat').scrollTop=0;});await sleep(300);const off=await read();await sleep(300);assert((await read())===off,'offscreen paint');
  await p.evaluate(()=>toBottom(true));await sleep(380);assert((await read())!==off,'not back');
  const firstTime=(await snap()).label;
  await sleep(1250);assert.notEqual((await snap()).label,firstTime,'timer frozen');
  await event({img:{url:resultUrl,name:'result.png',prompt:'Test'}});
  for(let i=0;!pending.size&&i<80;i++)await sleep(50);
  assert(pending.size,'result not requested');
  const delay=width===1320?15600:750;
  await p.evaluate(()=>renderChat());
  const waiting=await read();await sleep(delay);
  assert.notEqual((await read())===waiting,true,'frozen during slow download');
  console.log('Slow download', delay, 'ms, HTTP requests', requested);
  assert(await p.$('.gen.neb-wait .neb-out'),'overlay removed before load');
  released=true;for(const res of pending)deliver(res);
  await p.waitForFunction(()=>document.querySelector('.gen img')?.naturalWidth>0);
  assert(await p.$eval('.gen .neb-out',el=>el.getAnimations().length>0),'missing fade');
  await event({t:'OK'});await event({fin:true});await done();await sleep(670);
  assert(!(await p.$('.gen .neb-sky')));assert(await p.$('.gen img[data-zoom]'));assert(await p.$('.gen .gen-dl[download]'));
  assert(await p.$eval('.gen img',img=>img.naturalWidth>0&&getComputedStyle(img).opacity==='1'));
  await p.evaluate(()=>{window.emit=null;$('q').value='Video';send('Video');});await p.waitForFunction(()=>!!window.emit);
  await event({s:'video',q:'Film'});await event({vp:43});
  assert(await p.$('.draw.v .core-gather'));assert(!(await p.$('.draw .neb-sky')));assert.equal(await p.$eval('.draw.v .dbar i',i=>i.style.width),'43%');
  await event({s:'image',q:'Again'});await p.waitForSelector(sky);await p.evaluate(()=>{$('chat').scrollTop=0;});await sleep(150);
  await event({s:'fail',q:'Interrupted'});await event({fin:true});await done();assert(!(await p.$('.neb-sky')));assert.equal(await p.$eval('#chat',c=>c.scrollTop),0);
  await p.evaluate(()=>{window.emit=null;$('q').value='New';send('New');});await p.waitForFunction(()=>!!window.emit);
  await event({s:'image',q:'Unavailable'});await p.waitForSelector(sky);
  await event({img:{url:resultUrl+'?failed',name:'unavailable.png',prompt:'Missing'}});
  await p.waitForFunction(()=>{const img=document.querySelector('img[alt=Missing]');return img?.complete&&!img.naturalWidth&&!document.querySelector('.neb-sky,.neb-wait');});
  await event({fin:true});await done();console.log('PASS 404 cleanup');
  assert.deepEqual(errors,[]);console.log('PASS nebula',width,lang,'animation, reduced motion, offscreen, timer, result, video, interrupt, scroll');
 }finally{images?.close();images?.closeAllConnections();await b?.close();await app?.stop();rm(d);}
})().catch(e=>{console.error(e);process.exitCode=1;});
