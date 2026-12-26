'use strict';
const {copyApp,seed,startServer,rm}=require('../test/helpers');
const assert=require('node:assert/strict'),pp=require('puppeteer-core'),path=require('node:path');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
(async()=>{
 const d=copyApp(),errors=[];let app,b;
 try{
  seed(d);app=await startServer(d,{AGENT_CHECK:'off',PROBE_MODELS:'off'});
  b=await pp.launch({executablePath:process.env.CHROME_BIN,headless:true,args:process.env.CHROMIUM_SERVERLESS?[...require('@sparticuz/chromium').args.filter(x=>!x.startsWith('--use-')),'--disable-gpu','--disable-dev-shm-usage']:[]});
  const w=Number(process.env.SCREEN||1320),mobile=w<500,lang=w===320?'en':'ru';
  const p=await b.newPage();await p.setViewport({width:w,height:mobile?810:900,hasTouch:mobile,isMobile:mobile});
  await p.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
  p.on('pageerror',e=>errors.push(e.message));await p.setRequestInterception(true);p.on('request',r=>r.url().startsWith(app.base+'/')||/^(blob:|data:)/.test(r.url())?r.continue():r.abort());
  await p.evaluateOnNewDocument(()=>{
   if(location.pathname==='/demo/snake.html'){
    const raf=window.requestAnimationFrame.bind(window);window.gameFrames=0;
    window.requestAnimationFrame=f=>{window.gameFrames++;return raf(f);};
   }
  });
  await p.goto(app.base+'/?lang='+lang,{waitUntil:'load'});
  const box=await p.waitForSelector('#siteBox.ready',{timeout:8500});
  const center=async()=>{await box.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await sleep(500);};
  await center();const getGame=async()=>{const f=await (await p.$('#siteFrame')).contentFrame();await f.waitForSelector('#launch',{visible:true,timeout:4000});return f;};
  const game=await getGame();
  assert.equal(await game.$eval('#launchLabel',e=>e.textContent),lang==='ru'?'Играть':'Play');
  assert.equal(await p.$eval('#dExt',e=>e.href),game.url());
  const snapshot=async()=>game.evaluate(()=>{
   const cv=document.getElementById('c'),pixels=cv.getContext('2d').getImageData(0,0,cv.width,cv.height).data;
   let hash=1;for(let i=0;i<pixels.length;i+=12)hash=Math.imul(31,hash)+pixels[i]|0;
   return {frames:window.gameFrames,hash,score:document.getElementById('score').textContent,visible:!document.getElementById('launch').hidden};
  });
  const before=await snapshot();assert.equal(before.frames,0);assert.equal(before.score,'0');
  await game.evaluate(()=>{for(const code of ['ArrowUp','Space','KeyD']) window.dispatchEvent(new KeyboardEvent('keydown',{code}));});
  await sleep(1050);assert.deepEqual(await snapshot(),before);
  if(mobile){
   const pos=await box.boundingBox(),x=Math.round(pos.x+pos.width/2),y=Math.round(pos.y+pos.height*.7);
   const initial=await p.evaluate(()=>scrollY);const c=await p.createCDPSession();
   for(let j=0;j<=8;j++){
    await c.send('Input.dispatchTouchEvent',{type:j?'touchMove':'touchStart',touchPoints:[{x,y:y-j*12}]});await sleep(28);
   }
   await c.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await sleep(420);
   const diff=await p.evaluate(()=>scrollY)-initial;console.log('swipe page delta',diff);assert(diff>15);
   await center();assert.deepEqual(await snapshot(),before);
  }
  if(process.env.SHOTS)await box.screenshot({path:path.join(process.env.SHOTS,`Snake-${w}.png`)});
  await center();
  const rect=await box.boundingBox();console.log('view',await p.evaluate(()=>[innerWidth,innerHeight,scrollY,visualViewport.scale,document.elementFromPoint(innerWidth/2,innerHeight/2)?.id]));console.log('static preview',w,rect,before);
  const x=rect.x+rect.width*(w===1320?.19:.5),y=rect.y+rect.height*.5;
  if(mobile)await p.touchscreen.tap(x,y);else await p.mouse.click(x,y);
  await game.waitForFunction(()=>window.gameFrames>3 && document.getElementById('launch').hidden,{timeout:3200});
  await sleep(320);assert.notEqual((await snapshot()).hash,before.hash);
  await game.waitForSelector('#panel:not(.hide)',{timeout:9200});
  assert(Number((await snapshot()).score)>=10);await game.click('#play');
  await game.waitForSelector('html.running #panel.hide',{timeout:2000});
  await p.click('[data-demo="1"]');await p.waitForFunction(()=>document.getElementById('siteFrame').src.includes('morning')&&document.getElementById('siteBox').classList.contains('ready'));
  await p.click('[data-demo="0"]');await p.waitForFunction(()=>document.getElementById('siteFrame').src.includes('snake')&&document.getElementById('siteBox').classList.contains('ready'));
  const again=await getGame();assert.equal(await again.evaluate(()=>window.gameFrames),0);
  if(!mobile){await again.focus('#launch');await p.keyboard.press('Enter');await again.waitForFunction(()=>window.gameFrames>1,{timeout:3000});}
  assert.deepEqual(errors,[]);console.log('PASS snake',w,lang,'idle, click/tap, movement, restart, showcase tabs');
 }finally{await b?.close();await app?.stop();rm(d);}
})().catch(e=>{console.error(e);process.exitCode=1;});
