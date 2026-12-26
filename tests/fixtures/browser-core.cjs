'use strict';
// Test-only: return deterministic documents through the existing Chromium asset resolver.
const browser=require(process.cwd()+'/browser.js');
const original=browser.openPage;
browser.openPage=opts=>original({...opts,assetResolver:raw=>{
 const u=new URL(raw);
 if(!['a.example','b.example','duckduckgo.com'].includes(u.hostname))return {status:404,body:'Offline test'};
 if(u.pathname==='/files')return {contentType:'text/html; charset=UTF-8',body:`<!doctype html><title>Field notes</title><style>body{background:#173132;color:#eff6d8;padding:85px;font:30px Arial}h1{font:80px Georgia}a{color:#deb57a}input{display:block;margin:54px 0;font-size:28px}</style><p>STUDIO / 03</p><h1>Field notes.</h1><a href="/report.csv">Report.csv</a><input type="file" onchange="document.title='Shared '+this.files[0].name">`};
 if(u.pathname==='/live')return {contentType:'text/html; charset=UTF-8',body:`<!doctype html><meta charset="utf-8"><title>Studio • Motion</title><style>
 *{box-sizing:border-box}body{margin:0;background:#132724;color:#e7f3e4;font:28px Arial;min-height:2700px}header{margin:55px 65px;display:flex;justify-content:space-between;letter-spacing:4px}main{position:relative;border:1px solid #477368;height:562px;margin:50px 64px;overflow:hidden;border-radius:36px;background:repeating-radial-gradient(circle at 83% 46%,transparent 0 45px,#578678 46px,transparent 47px),linear-gradient(115deg,#153931,#275448)}main:before{position:absolute;content:'';top:4%;right:8%;height:282px;width:282px;border-radius:50%;background:radial-gradient(circle at 20% 14%,#fffadb,#eeb26e 39%,#d76638 68%,#6b2e26 95%);box-shadow:0 18px 60px #141e19aa;animation:arc 2s infinite alternate ease-in-out}@keyframes arc{to{transform:translate(-120px,210px)}}h1{font:100px/1.02 Georgia;margin:80px 60px 50px;letter-spacing:-3px}button{margin:20px 60px;border:none;border-radius:50px;background:#d2f6b4;color:#122d26;font:26px Arial;padding:23px 48px}button:hover{background:white}footer{margin:0 65px;color:#b0d2be}</style><header><b>ORBITAL</b><span>STUDY &nbsp; 01 / 04</span></header><main><h1>Objects<br>in motion.</h1><button onclick="this.innerText='Playing'">Play study →</button></main><footer>INTERACTIVE STUDIES &nbsp; / &nbsp; 2026</footer><script>
 document.addEventListener('mouseup',()=>{if(String(getSelection()).length)document.title='Selected';});
 window.addEventListener('scroll',()=>document.title=scrollY>0?'Scrolled':'Top');
 document.querySelector('button').addEventListener('click',()=>document.title='Played');
 </script>`};
 const name=u.hostname==='duckduckgo.com'?'Search':u.pathname==='/next'?'Next':'Example';
 return {contentType:'text/html; charset=UTF-8',body:`<!doctype html><title>${name}</title><style>body{margin:0;font:48px Arial;background:#f8f6f1}a{display:block;padding:64px}</style><a href="/next">${name}</a><input>`};
}});

// Test-only stand-in for two calls from an AI provider. No extra HTTP route.
if(process.env.PREMIER_LIVE_DEMO==='1'){
 const api=require(process.cwd()+'/browser-session.js'),create=api.create;
 api.create=options=>{
  const sessions=create({...options,settleMs:80}),live=sessions.live;
  let demo=false;
  sessions.live=(uid,...args)=>{
   const src=live(uid,...args);
   if(src&&!demo&&!src.state().hold&&src.state().url==='https://a.example/live'){
    demo=true;
    (async()=>{
     await new Promise(r=>setTimeout(r,800));
     const opt={brand:'claude',display:'Claude'};
     await sessions.act(uid,'browser_scroll',{direction:'up'},opt);
     await new Promise(r=>setTimeout(r,800));
     await sessions.act(uid,'browser_click',{ref:1},opt);
    })().catch(e=>console.error('Demo:',e.message));
   }
   return src;
  };
  return sessions;
 };
}
// Browser Cloud fixture: offline substitute only for the public file transport.
if(process.env.PREMIER_CLOUD_DEMO==='1'){
 const mod=require(process.cwd()+'/browser-cloud.js'),create=mod.create;
 mod.create=o=>create({...o,fetchFile:async url=>{
  if(url!=='https://a.example/report.csv')throw Error('offline');
  const body=Buffer.from('a,b\n1,2\n');return Object.assign(require('node:stream').Readable.from([body]),{headers:{'content-length':body.length}});
 }});
}
