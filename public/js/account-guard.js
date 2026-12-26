// Bind requests to the user rendered into this page. No credentials cross the channel.
(() => {
  'use strict';
  const owner=document.currentScript.dataset.owner;
  if(!owner) return;
  const send=window.fetch.bind(window);
  let channel, leaving=false, checking=false;
  function leave() {
    if(leaving) return;
    leaving=true;
    document.documentElement.style.visibility='hidden';
    location.replace(location.pathname.startsWith('/developers')?'/developers':'/chat');
  }
  window.fetch=async (input,options={})=>{
    const request=input instanceof Request;
    const url=new URL(request?input.url:input,document.baseURI);
    if(url.origin!==location.origin || !url.pathname.startsWith('/api/')) return send(input,options);
    const headers=new Headers(options.headers || (request?input.headers:undefined));
    headers.set('X-Premier-Owner',owner);
    const response=await send(input,{...options,headers});
    if(response.headers.get('X-Premier-Changed')==='1') {
      leave(); throw new DOMException('Account changed','AbortError');
    }
    if(response.ok && (url.pathname==='/api/auth/logout' || (url.pathname==='/api/account' && options.method==='DELETE'))) channel?.postMessage('changed');
    return response;
  };
  async function check() {
    if(leaving || checking) return;
    checking=true;
    try { const r=await fetch('/api/auth/accounts',{cache:'no-store',signal:AbortSignal.timeout(7000)}); if(r.status===401) leave(); }
    catch {} finally { checking=false; }
  }
  try {
    channel=new BroadcastChannel('premier-profiles');
    channel.onmessage=check;
    channel.postMessage('ready');
  } catch {}
  window.addEventListener('pageshow',e=>{if(e.persisted)check();});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)check();});
  window.addEventListener('premier-profiles-changed',()=>channel?.postMessage('changed'));
})();
