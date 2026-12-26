'use strict';
// Browser Live: one read-only stream per account. Commands stay on /api/browser/input.
const profiles = Object.freeze({eco:[42,12],balanced:[65,20],high:[83,25],auto:[64,25]});
function policy(mode,latency,hold,busy){
  let [quality,fps]=profiles[Object.hasOwn(profiles,mode)?mode:'auto'];
  if(mode==='auto'&&latency>95){quality=44;fps=10;}
  else if(mode==='auto'&&latency>55){quality=54;fps=16;}
  return {quality,fps:Math.min(fps,hold?25:busy?10:2)};
}
async function connect(page){
  if(page.createCDPSession)return page.createCDPSession();
  if(page.context?.().newCDPSession)return page.context().newCDPSession(page);
  return page.target().createCDPSession();
}
const streams=new Map();
function serve({uid,ws,source,authorize,mode='auto',width=1280}){
  if(!Object.hasOwn(profiles,mode))mode='auto';
  if(streams.has(uid)){
    const previous=streams.get(uid);
    if(previous.valid()){ws.close(1013);return;}
    previous.end(4001);
  }
  width=mode==='high'?1280:mode==='eco'?640:[640,960,1280].includes(width)?width:1280;
  const {page,valid,state,subscribe}=source;
  let ended=false,cdp,off=()=>{},lastState='',lastCheck=0,lastTitle=0,latency=0;
  let raw=null,pending=null,last=null,sent=0,waiting=false,blocked=false,count=0,seq=0,quality=0,restarting=false;
  let pumpTimer,stillTimer,watch,deadline,heartbeat=0,motion=0,polishing=false;
  const discard=client=>{if(client){client.off?.('Page.screencastFrame',onFrame);client.detach().catch(()=>{});}};
  function end(code=1000){
    if(ended)return;ended=true;clearInterval(watch);clearTimeout(deadline);clearTimeout(stillTimer);clearTimeout(pumpTimer);
    off();discard(cdp);raw=pending=last=null;streams.delete(uid);ws.close(code);
  }
  function alive(force=false){
    if(ended)return false;
    try{
      if(!valid()){end(4001);return false;}
      if(force||Date.now()-lastCheck>=400){if(!authorize()){end(4003);return false;}lastCheck=Date.now();}
      return true;
    }catch{end(1011);return false;}
  }
  function meta(){
    if(!alive()||blocked)return;
    const text=JSON.stringify({state:state()});
    if(text!==lastState||Date.now()-heartbeat>=2500){lastState=text;heartbeat=Date.now();blocked=!ws.send(text);}
  }
  function pump(){
    if(!pending||waiting||blocked||pumpTimer||!alive())return;
    const s=source.activity(),p=policy(mode,latency,s.hold,s.busy);
    const ms=sent+Math.ceil(1000/p.fps)-Date.now();
    if(ms>0){pumpTimer=setTimeout(()=>{pumpTimer=null;pump();},ms);return;}
    // Do not allocate a JPEG for each discarded frame under backpressure.
    const item=typeof pending==='string'?Buffer.from(pending,'base64'):pending;pending=null;
    if(!item.length||item.length>4*1024*1024)return;
    if(last&&item.equals(last))return;
    last=item;sent=Date.now();waiting=true;seq++;
    // Only one unacknowledged JPEG plus one replaceable pending frame.
    blocked=!ws.send(item);clearTimeout(deadline);
  }
  function queue(buf){if(!buf.length||buf.length>4*1024*1024)return;pending=buf;pump();}
  async function polish(version){
    if(polishing||!alive()||mode==='eco')return;
    polishing=true;
    try{
      const image=await page.screenshot({type:'jpeg',quality:mode==='balanced'?76:90});
      if(motion===version&&alive())queue(Buffer.from(image));
    }catch{}finally{polishing=false;}
  }
  function onFrame(ev){
    if(ended)return;
    cdp.send('Page.screencastFrameAck',{sessionId:ev.sessionId}).catch(()=>end(1011));
    if(!alive()||typeof ev.data!=='string'||ev.data.length>5600000)return;
    if(!ev.data||ev.data===raw)return;raw=ev.data;
    pending=raw;pump();const version=++motion;clearTimeout(stillTimer);
    stillTimer=setTimeout(()=>polish(version),650);
  }
  async function configure(q){
    if(restarting||ended)return;restarting=true;
    try{
      if(quality)await cdp.send('Page.stopScreencast');
      if(!alive())return;
      quality=q;await cdp.send('Page.startScreencast',{format:'jpeg',quality:q,maxWidth:width,maxHeight:width*5/8,everyNthFrame:1});
    }catch{end(4002);}finally{restarting=false;}
  }
  streams.set(uid,{end,valid});
  ws.once('close',()=>end());ws.on('drain',()=>{blocked=false;pump();});
  ws.on('message',(data,binary)=>{
    if(binary||++count>80||!waiting||data!==String(seq))return end(1008);
    const elapsed=Date.now()-sent;latency=latency?latency*.8+elapsed*.2:elapsed;
    waiting=false;pump();
  });
  if(!alive(true))return;
  off=subscribe(event=>{if(alive()&&!blocked)blocked=!ws.send(JSON.stringify({cursor:event}));});
  deadline=setTimeout(()=>end(4002),4000);
  watch=setInterval(()=>{
    count=0;if(!alive(true))return;
    const now=Date.now();if((waiting&&now-sent>6000)||(blocked&&now-Math.max(sent,heartbeat)>6000))return end(1013);
    if(now-lastTitle>1100){lastTitle=now;source.refresh?.();}
    meta();
    if(mode==='auto'&&quality&&now-(source.tuned||0)>2200){
      const next=policy(mode,latency,true,false).quality;
      if(quality!==next){source.tuned=now;void configure(next);}
    }
  },450);
  meta();
  connect(page).then(client=>{
    if(!alive()){discard(client);return;}
    cdp=client;client.on('Page.screencastFrame',onFrame);
    return configure(policy(mode,0,true,false).quality);
  }).catch(()=>end(4002));
  return end;
}
module.exports={serve,policy};
