'use strict';
const toolModes=(()=>{
  const en=document.documentElement.lang==='en';
  const labels=en?{auto:'Automatic',on:'On',off:'Off'}:{auto:'Автоматически',on:'Включено',off:'Выключено'};
  const webName=en?'Web':'Интернет', cloudName=en?'Cloud':'Облако';
  const valid=v=>Object.hasOwn(labels,v)?v:'off';
  const web=()=>valid(S.webMode??(S.web===undefined?'auto':S.web?'on':'off'));
  function cloud(){
    if(!AG.on||AG.mode==='pc')return 'off';
    return valid(S.cloudMode??(AG.mode==='cloud'?'on':'auto'));
  }
  // A stale Docker status must not hide the user's opt-out. Server checks readiness.
  const configurable=()=>clOk() || (CL.st?.mode==='docker' && CL.st.quotaMB>0);
  const unavailable=en?'Temporarily unavailable':'Временно недоступно';
  function request(){
    return {webMode:CFG.search?web():'off',cloudMode:configurable()?cloud():'off'};
  }
  function paint(b,name,value){
    b.dataset.coreTip=name+' · '+labels[value]; b.setAttribute('aria-label',b.dataset.coreTip);
    b.querySelector('span').textContent=name+(value==='auto'?(en?' · Auto':' · Авто'):'');
    b.classList.toggle('on',value==='on'); b.setAttribute('aria-pressed',value==='auto'?'mixed':String(value==='on'));
  }
  function webButton(){const b=$('webBtn');b.hidden=!CFG.search;paint(b,webName,web());}
  function cloudButton(b){
    if(configurable() && AG.mode!=='pc'){
      paint(b,cloudName,cloud());
      if(!clOk())b.dataset.coreTip+=' · '+unavailable;
    }
    if(b.dataset.coreTip)b.setAttribute('aria-label',b.dataset.coreTip);
  }
  function control(name,value,change){
    const label=document.createElement('label');label.className='fsm-ck';label.textContent=name;
    const select=document.createElement('select');select.setAttribute('aria-label',name);
    select.style.cssText='min-width:0;margin-inline-start:auto;padding:6px;border:1px solid #8886;border-radius:8px;background:transparent;color:inherit;font:inherit';
    for(const [key,title] of Object.entries(labels))select.add(new Option(title,key,false,value===key));
    select.onchange=()=>change(select.value);label.append(select);return label;
  }
  function menu(){
    dlgW(false);
    $('dtitle').textContent=webName;
    const close=document.createElement('button');close.type='button';close.className='btn';close.textContent=en?'Done':'Готово';
    const field=control(webName,web(),v=>{S.webMode=v;S.web=v==='on';save();webButton();});
    field.className='field';close.onclick=closePanel;
    $('dbody').replaceChildren(field,close);$('modal').classList.add('on');
  }
  function target(mode){
    // Save the effective legacy choice before changing the device, not after.
    if(AG.mode!=='pc') { S.cloudMode=cloud(); save(); }
    AG.mode=mode;
    AG.on=mode==='pc'||valid(S.cloudMode??'auto')!=='off';
    agSave(); agRender();
  }
  function cloudMenu(m){
    const input=m.querySelector('#agOn');if(!input||!configurable())return;
    input.closest('label').replaceWith(control(cloudName,cloud(),v=>{
      S.cloudMode=v;AG.mode='cloud';AG.on=v!=='off';agSave();save();agRender();
    }));
  }
  return {configurable,unavailable,request,webButton,cloudButton,menu,cloudMenu,target,cloud};
})();
