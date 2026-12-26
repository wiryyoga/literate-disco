'use strict';
const {copyApp,seed,startServer,rm}=require('../test/helpers');
const assert=require('node:assert/strict'),pp=require('puppeteer-core');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const d=copyApp();let app,b,p;const errors=[];
 try{
  seed(d);
  require('fs').writeFileSync(d+'/data/models.json',JSON.stringify([{id:'111111111111',name:'Claude',modelId:'claude-test',baseUrl:'http://127.0.0.1:1/v1',apiKey:'dummy-test-only',weight:1,plans:['free','pro'],vision:process.env.SCREEN!=='320'}]));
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
   await p.waitForFunction(()=>!$('baPick').disabled&&$('brFrame').complete);
   const bounds=await p.evaluate(()=>['baTools','baPick','baShare','baLog','baStop'].map(id=>{const r=$(id).getBoundingClientRect();return [id,r.x,r.right,r.width];}));console.log('Layout',bounds);assert(bounds.every(([,x,r,w])=>x>=-1&&r<=width+1&&w>0));
   await p.waitForFunction(()=>!!curModel());await shot('AI');await click('#baPick');await p.waitForSelector('#baPaper',{visible:true});
   const paper=await p.$eval('#baPaper',e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height]});
   if(width>500){await p.mouse.move(paper[0]+10,paper[1]+10);await p.mouse.down();await p.mouse.move(paper[0]+paper[2]*.88,paper[1]+paper[3]*.8,{steps:6});await p.mouse.up();}
   else if(width===390){
    const [px,py,pw,ph]=paper;
    await p.touchscreen.touchStart(px+5,py+6);
    for(let i=1;i<=6;i++)await p.touchscreen.touchMove(px+pw*.75*i/6,py+ph*.7*i/6);
    await p.touchscreen.touchEnd();
   }else await click('#baEntire');
   await p.waitForFunction(()=>$('baWords').value.length>0);await p.evaluate(()=>{if(!$('baText').checked)$('baText').click();});await pause(240);await shot('Ask');
   const crop=await p.evaluate(()=>{const {rect:r}=BA.selection,c=$('baPaper');return [Math.round(c.width*r.w/1280),Math.round(c.height*r.h/800),c.width,c.height,$('baImage').checked];});
   if(width!==320)assert(crop[4]&&crop[0]<crop[2]&&crop[1]<crop[3]);else assert(!crop[4]);
   await click('#baAttach');assert(await p.evaluate(()=>PEND.some(a=>a.name==='Browser.txt'&&a.text&&!a.up)&&!BA.selection));
   const got=await p.evaluate(async()=>{const a=PEND.find(a=>a.name==='Browser.jpg');if(!a)return null;const img=new Image();img.src=a.url;await img.decode();return [img.naturalWidth,img.naturalHeight,!!a.up];});
   assert.deepEqual(got,width===320?null:[crop[0],crop[1],false]);
   console.log('PASS draft',width,'image',got);if(width<500)await p.evaluate(()=>brShow());
   await p.waitForFunction(()=>BR.open&&!BR.locks&&!$('baShare').disabled);
   await pause(380);await click('#brHold');await p.waitForFunction(()=>!BR.hold&&BR.title==='Played'&&BA.activity.filter(a=>a.status==='done').length>=2,{timeout:24000});
   await click('#brHold');await p.waitForFunction(()=>BR.hold&&!BR.locks&&BL.phase==='live');await pause(450);await click('#baShare');
   await p.waitForSelector('.core-capsule button',{visible:true});await p.evaluate(()=>document.querySelector('.core-capsule button:last-child').click());
   await p.waitForFunction(()=>BA.shared&&!BR.locks);await click('#baLog');await p.waitForFunction(()=>$('baList').children.length>=2&&BL.phase==='live');await pause(280);await shot('Activity');await click('#baDismiss');
   await click('#baStop');await p.waitForFunction(()=>BA.halted&&BR.hold&&!BA.shared);console.log('PASS share and stop',width);
   await p.evaluate(()=>brHide());assert.equal(await p.evaluate(()=>BL.ws),null);
   await p.evaluate(()=>brSend({type:'close',tab:BR.active}));console.log('PASS stopped',width);await p.close();p=null;
  }
  assert.deepEqual(errors,[]);
 }catch(e){if(p)console.log('DEBUG',await p.evaluate(()=>[document.getElementById('brIssue')?.textContent,BL.phase,BL.frames,BR.doc,BL.ws?.readyState,BR.title,BR.open,BR.alive,BR.locks,BR.url,BR.active,BR.enabled,BR.tabs.length,BR.full,BR.hold,document.activeElement?.id]).catch(()=>0));console.log(app?.log().slice(-650));throw e;}
 finally{await b?.close();await app?.stop();rm(d);}
})().catch(e=>{console.error(e);process.exitCode=1;});
