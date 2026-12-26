'use strict';
const {copyApp,seed,startServer,rm}=require('../test/helpers');
const assert=require('node:assert/strict'),pp=require('puppeteer-core');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const d=copyApp();let app,b,p;const errors=[];
 try{
  seed(d);
  const env={PREMIER_LIVE_DEMO:'1',NODE_OPTIONS:'--require="'+require.resolve('../tests/fixtures/browser-core.cjs')+'"',AGENT_CHECK:'off',PROBE_MODELS:'off'};
  for(const k of ['NODE_PATH','LD_LIBRARY_PATH','CHROMIUM_PATH','BROWSER_NO_SANDBOX','TMPDIR','HOME'])if(process.env[k])env[k]=process.env[k];
  app=await startServer(d,env);
  b=await pp.launch({executablePath:process.env.CHROME_BIN,headless:true,args:process.env.CHROMIUM_SERVERLESS?[...require('@sparticuz/chromium').args.filter(x=>!x.startsWith('--use-')&&(process.env.QA_SMALL_RAM==='1'||!x.includes('single-process'))),'--disable-gpu','--disable-dev-shm-usage']:[]});
  await b.defaultBrowserContext().setCookie({name:'premier_session',value:'tok1',url:app.base});
  for(const [width,lang,theme] of [[1320,'ru','dark'],[390,'ru','dark'],[320,'en','light']]){
   if(process.env.SCREEN && width!==Number(process.env.SCREEN))continue;
   p=(await b.pages())[0]||await b.newPage();p.setDefaultTimeout(15000);
   p.on('pageerror',e=>{console.error('PAGE',e.message);errors.push(e.message);});
   await p.setRequestInterception(true);p.on('request',r=>r.url().startsWith(app.base+'/')||/^(blob:|data:)/.test(r.url())?r.continue():r.abort());
   await p.setViewport({width,height:width===320?680:840,isMobile:width<500,hasTouch:width<500});await p.emulateMediaFeatures([{name:'prefers-color-scheme',value:theme},{name:'prefers-reduced-motion',value:'reduce'}]);
   const click=async sel=>{await p.waitForSelector(sel,{visible:true});if(width<500)await p.tap(sel);else await p.click(sel);await pause(100);};
   const ready=async n=>p.waitForFunction(n=>!BR.locks&&BR.tabs.length===n,{},n);
   const shot=async n=>{if(process.env.SHOTS)await p.screenshot({path:process.env.SHOTS+'/'+n+'-'+width+'.png'});};
   await p.goto(app.base+'/chat?lang='+lang,{waitUntil:'domcontentloaded'});await pause(520);
   if(width<500){await click('#openSide');await pause(280);}
   await click('#brLaunch');await p.waitForSelector('#brQuery',{visible:true});await pause(350);
   assert.equal(await p.evaluate(()=>document.documentElement.lang),lang);
   assert(await p.evaluate(()=>BR.enabled));
   await p.evaluate(()=>brAddress('https://a.example/live'));
   await p.waitForFunction(()=>BL.phase==='live'&&BL.frames>=3&&!BR.locks);
   console.log('LIVE',width,await p.evaluate(()=>[BL.phase,BR.doc,BR.active,BL.frames,BL.width,document.getElementById("brView").clientWidth,document.getElementById("brFrame").naturalWidth]));
   const rect=()=>p.$eval('#brFrame',f=>{const r=f.getBoundingClientRect();return [r.left,r.top,r.width,r.height];});
   const [x,y,w,h]=await rect();
   assert(w>250&&h>150);
   await shot('Live');
   if(width===1320){
    await pause(800);const start=await p.evaluate(()=>[performance.now(),BL.frames]);await pause(5500);
    const end=await p.evaluate(()=>[performance.now(),BL.frames]);
    console.log('MEASURE',end[1]-start[1],'decoded JPEGs in',Math.round(end[0]-start[0]),'ms, FPS',((end[1]-start[1])*1000/(end[0]-start[0])).toFixed(1));
    assert(end[1]>start[1]+5);
    await p.mouse.move(x+w*.105,y+h*.345);await p.mouse.down();await p.mouse.move(x+w*.29,y+h*.345,{steps:5});await p.mouse.up();await p.waitForFunction(()=>BR.title==='Selected');console.log('PASS drag selected text');
   }
   await click('#brSignal');await shot('Quality');
   await click('#brPlus');assert.equal(await p.evaluate(()=>BL.zoom),1.25);
   await click('#brZoom');assert.equal(await p.evaluate(()=>BL.zoom),1);
   await click('[data-bl-mode=eco]');await p.waitForFunction(()=>BL.phase==='live'&&BL.mode==='eco');
   console.log('PASS quality change',width);
   if(width<500){
    const session=await p.createCDPSession();
    const gesture=(type,points)=>session.send('Input.dispatchTouchEvent',{type,touchPoints:points.map(([x,y],id)=>({x,y,id}))});
    const tx=x+w/2,ty=y+h/2;
    await gesture('touchStart',[[tx-28,ty],[tx+28,ty]]);await gesture('touchMove',[[tx-62,ty],[tx+62,ty]]);await gesture('touchEnd',[]);
    await p.waitForFunction(()=>BL.zoom>1.5);console.log('PASS pinch',width,await p.evaluate(()=>BL.zoom));
    await click('#brSignal');await click('#brZoom');await click('#brSignal');
    await gesture('touchStart',[[tx,ty+60]]);await gesture('touchMove',[[tx,ty]]);await gesture('touchMove',[[tx,ty-40]]);await gesture('touchEnd',[]);await p.waitForFunction(()=>BR.title==='Scrolled');console.log('PASS touch scroll');
   }else{
    await p.mouse.move(x+w/2,y+h/2);await p.mouse.wheel({deltaY:140});await p.waitForFunction(()=>BR.title==='Scrolled');console.log('PASS wheel');
    const snapshot=p.waitForResponse(r=>r.url()===app.base+'/api/browser/frame'&&r.status()===200);
    await p.evaluate(()=>BL.ws.close());await p.waitForFunction(()=>BL.phase==='http');
    const resp=await snapshot;assert.match(resp.headers()['content-type'],/image\/jpeg/);
    await p.waitForFunction(()=>BL.phase==='live');console.log('PASS disconnect → JPEG → Live');
    await click('#brHold');await p.waitForFunction(()=>!BR.hold&&BL.phase==='live');
    await p.waitForFunction(()=>!document.getElementById('brPointer').hidden&&document.getElementById('brPointer').textContent==='Claude');
    await pause(220);assert(await p.$eval('#brPointer',el=>getComputedStyle(el).color==='rgb(255, 151, 111)'));await shot('Pointer');await p.waitForFunction(()=>BR.title==='Played');console.log('PASS browser_click + Prism cursor via real stream');
    await click('#brHold');await p.waitForFunction(()=>BR.hold&&BL.phase==='live');
   }
   assert(await p.evaluate(()=>['brSignal','brHold','brEnd'].every(id=>{const r=document.getElementById(id).getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1;})));
   await p.evaluate(()=>brHide());assert.equal(await p.evaluate(()=>BL.ws),null);
   await p.evaluate(()=>brSend({type:'close',tab:BR.active}));console.log('PASS stopped',width);await p.close();p=null;
  }
  assert.deepEqual(errors,[]);
 }catch(e){if(p)console.log('DEBUG',await p.evaluate(()=>[document.getElementById('brIssue')?.textContent,BL.phase,BL.frames,BR.doc,BL.ws?.readyState,BR.title,BR.open,BR.alive,BR.locks,BR.url,BR.active,BR.enabled,BR.tabs.length,BR.full,BR.hold,document.activeElement?.id]).catch(()=>0));console.log(app?.log().slice(-650));throw e;}
 finally{await b?.close();await app?.stop();rm(d);}
})().catch(e=>{console.error(e);process.exitCode=1;});
