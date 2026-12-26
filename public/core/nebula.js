// Premier Nebula. A single scene owned by the active chat, with no generation or scroll logic.
(() => {
  'use strict';
  const root = document.documentElement, motion = matchMedia('(prefers-reduced-motion: reduce)');
  const reduced = () => motion.matches || root.dataset.coreMotion === 'reduce';
  const tau = Math.PI * 2;
  let current, sky;
  function texture() {
    if (!sky) {
      sky = new Image();
      sky.onload = () => current?.refresh();
      sky.src = '/core/nebula.png?v=1';
    }
    return sky;
  }
  function scene(canvas, id, index) {
    if (!motion.addEventListener) return null;
    const c = canvas.getContext('2d');
    if (!c) return null;
    const atlas = texture();
    let seed = 5021;
    const rand = () => (seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 4294967296;
    const dots = Array.from({length: 336}, () => ({
      a:rand()*tau, r:.086+Math.sqrt(rand())*.63, z:rand()**3, phase:rand()*tau, speed:.4+rand()*.9
    }));
    let frame=0, visible=false, last=0, t=0, compact=false, closed=false, img=null, fading=0, timeout=0;
    const io = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
      visible=entries[entries.length-1].isIntersecting; refresh();
    }) : null;
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
    const mo = new MutationObserver(refresh);
    function resize() {
      if (closed) return;
      const w=canvas.getBoundingClientRect().width;
      if (!w) return;
      compact=w<430;
      const size=Math.min(compact?540:820,Math.round(w*Math.min(2,devicePixelRatio||1)));
      if (size>0 && (size!==canvas.width || size!==canvas.height)) {canvas.width=canvas.height=size; refresh();}
    }
    function glow(x,y,r,rgb,intensity) {
      const g=c.createRadialGradient(x,y,0,x,y,r);
      for (const [k,a] of [[0,1],[.18,.64],[.49,.23],[1,0]]) g.addColorStop(k,`rgba(${rgb},${intensity*a})`);
      c.fillStyle=g;c.fillRect(x-r,y-r,r*2,r*2);
    }
    function spark(x,y,r) {
      c.save();c.translate(x,y);c.scale(r,r);c.beginPath();
      c.moveTo(0,-1);
      for(let i=0;i<4;i++) {c.quadraticCurveTo(.135,-.135,1,0);c.rotate(Math.PI/2);}
      c.closePath();c.fill();c.restore();
    }
    function paint() {
      const s=canvas.width/600, pulse=(1-Math.cos(t*1.48))*.5;
      c.setTransform(s,0,0,s,0,0);c.fillStyle='#0a090e';c.fillRect(0,0,600,600);
      c.translate(300,278);
      if (atlas.naturalWidth) {
        // Opposing dust layers share one locally cached, precomputed noise field.
        c.save();c.rotate(.085*Math.sin(.25*t));
        const r=354+11*Math.sin(t*.46);
        c.globalAlpha=.84+.075*Math.sin(t*.74);c.drawImage(atlas,-r,-r,2*r,2*r);c.restore();
        c.save();c.globalCompositeOperation='screen';c.globalAlpha=.22+.07*Math.sin(t*.63+.9);
        c.rotate(Math.PI+.23*Math.sin(t*.31+.8));c.scale(1+.06*Math.sin(.45*t),.91+.07*Math.cos(.39*t));
        c.drawImage(atlas,-355,-352,710,704);c.restore();
      } else glow(0,0,370,'157,66,22',.56);
      c.globalCompositeOperation='lighter';
      glow(-155+55*Math.sin(.48*t),52+45*Math.cos(.38*t),190,'247,87,16',.19);
      glow(139+50*Math.cos(.35*t),-99+47*Math.sin(.49*t),149,'255,154,37',.18);
      const wave=(t/5.2+.17)%1, radius=32+wave*360;
      const ring=c.createRadialGradient(0,0,0,0,0,radius);
      ring.addColorStop(0,'rgba(255,139,52,0)');ring.addColorStop(.65,`rgba(255,160,56,${.115*Math.sin(wave*Math.PI)})`);
      ring.addColorStop(1,'rgba(250,133,35,0)');c.fillStyle=ring;c.fillRect(-radius,-radius,2*radius,2*radius);
      for(let i=0;i<(compact?174:dots.length);i++) {
        const p=dots[i],a=p.a+t*(.014+.038*p.z), d=600*p.r+7*Math.sin(p.phase+t*.41);
        const x=d*Math.cos(a), y=d*Math.sin(a)*.92, k=.5+.5*Math.cos(p.phase+t*p.speed*1.55);
        if(Math.abs(x)>308||Math.abs(y)>327) continue;
        c.globalAlpha=(.26+.74*k)*(.4+.55*p.z);
        c.fillStyle=i%3?'#ffd08a':'#fff3da';
        const size=.43+p.z*(.69+k*.55);
        c.beginPath();c.arc(x,y,size,0,tau);c.fill();
        if (p.z>.86) {
          glow(x,y,7,'251,151,54',.56);
          if(i%3===0) {c.fillStyle='#ffe3b0';spark(x,y,2.6+3.6*k);}
        }
      }
      c.globalAlpha=1;
      glow(0,0,121+28*pulse,'255,119,25',.3+.11*pulse);
      glow(0,0,50+14*pulse,'255,165,54',.61);
      c.save();c.scale(1,.022);glow(0,0,130+25*pulse,'255,169,79',.5);c.restore();
      c.fillStyle='#ffefbd';spark(0,0,32+pulse*4);
      c.globalCompositeOperation='source-over';
      const shade=c.createRadialGradient(0,0,125,0,0,418);shade.addColorStop(0,'rgba(8,6,9,0)');shade.addColorStop(1,'rgba(8,6,9,.64)');
      c.fillStyle=shade;c.fillRect(-300,-278,600,600);
    }
    function tick(now) {
      if (!canvas.isConnected) return dispose();
      const dt=now-last, gap=1000/(compact?20:30);
      if(dt>=gap-.6){t+=Math.min(.1,dt/1000);last=now;paint();}
      frame=requestAnimationFrame(tick);
    }
    function refresh(){
      cancelAnimationFrame(frame);frame=0;
      if (closed || !visible || document.hidden || !canvas.isConnected) return;
      paint();last=performance.now();
      if (!reduced() && !fading) frame=requestAnimationFrame(tick);
    }
    function dispose(){
      if(closed)return;closed=true;
      cancelAnimationFrame(frame);io?.disconnect();ro?.disconnect();mo.disconnect();
      document.removeEventListener('visibilitychange',refresh);motion.removeEventListener('change',refresh);
      clearTimeout(timeout);detach();canvas.remove();if(current?.canvas===canvas)current=null;
    }
    function detach(){
      if(!img)return;
      img.removeEventListener('load',loaded);img.removeEventListener('error',dispose);
      img.parentElement?.classList.remove('neb-wait');img=null;
    }
    function loaded(){
      if(!img || !img.naturalWidth || !img.isConnected)return;
      img.parentElement.classList.remove('neb-wait');
      if (reduced() || !canvas.animate || !visible || document.hidden) return dispose();
      if(fading)return;
      fading=performance.now();cancelAnimationFrame(frame);frame=0;
      canvas.animate([{opacity:1},{opacity:0}],{duration:580,fill:'forwards',easing:'ease-out'});
      clearTimeout(timeout);timeout=setTimeout(dispose,600);
    }
    function reveal(target){
      if (target===img)return;
      detach();img=target;
      target.parentElement.append(canvas);canvas.classList.add('neb-out');refresh();
      // Lazy images may not have started fetching during this synchronous render.
      // Promote only this newly completed, visible generation, never the chat history.
      if (visible && !document.hidden) target.loading='eager';
      if(fading)return;
      if(target.complete && target.naturalWidth) return loaded();
      target.parentElement.classList.add('neb-wait');
      target.addEventListener('load',loaded);target.addEventListener('error',dispose);
      // Stay visible until the image loads, fails, or the chat changes.
    }
    mo.observe(root,{attributes:true,attributeFilter:['data-core-motion']});
    motion.addEventListener('change',refresh);document.addEventListener('visibilitychange',refresh);
    ro?.observe(canvas);if(io)io.observe(canvas);else visible=true;
    resize();refresh();
    return {canvas,id,index,refresh,dispose,reveal,get finishing(){return !!img;}};
  }
  function sync(col) {
    if (!current && !col.querySelector('.gen.draw.nebula')) return;
    const slot=col.querySelector('.gen.draw.nebula canvas');
    if (slot) {
      const id=slot.closest('.msg')?.dataset.id, index=slot.closest('.gens').querySelectorAll('.gen > img').length;
      if(current && !current.finishing && current.id===id && current.index===index){
        slot.replaceWith(current.canvas);return;
      }
      current?.dispose();current=scene(slot,id,index);
    } else if (current) {
      const msg=Array.from(col.querySelectorAll('.msg.a')).find(n=>n.dataset.id===current.id);
      const picture=msg?.querySelectorAll('.gens .gen > img')[current.index];
      if (picture) current.reveal(picture);else current.dispose();
    }
  }
  window.PremierNebula={sync};
})();
