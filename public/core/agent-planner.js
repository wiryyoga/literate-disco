// Agent Planner: a single live checklist per assistant response. No model HTML.
window.AgentPlanner=(()=>{
 'use strict';
 const en=document.documentElement.lang==='en',t=(ru,us)=>en?us:ru;
 const labels={pending:t('Ожидает','Pending'),running:t('В работе','In progress'),completed:t('Выполнено','Completed'),review:t('Нужна проверка','Needs review'),failed:t('Ошибка','Failed'),waiting:t('Нужен ответ','Waiting for you'),skipped:t('Пропущено','Skipped')};
 const marks={pending:'',running:'',review:'M8 4v5m0 2.5v.1',failed:'M5.5 5.5l5 5m0-5-5 5',waiting:'M6 5v6m4-6v6',completed:'M4.5 8l2.4 2.5 4.8-5',skipped:'M5 8h6'};
 const choices=new WeakMap();
 const valid=p=>p&&Number.isSafeInteger(p.rev)&&p.rev>0&&typeof p.title==='string'&&p.title.length<=88&&Array.isArray(p.items)&&p.items.length>=2&&p.items.length<=16&&p.items.every((x,i)=>x&&x.id===i+1&&typeof x.text==='string'&&x.text.length<=140&&typeof x.status==='string'&&Object.hasOwn(labels,x.status)&&(x.status!=='completed'||(Number.isSafeInteger(x.proof?.seq)&&x.proof.seq>0&&x.proof.seq<p.rev&&typeof x.proof.tool==='string'&&/^[a-z0-9_]{1,46}$/.test(x.proof.tool))));
 function accept(m,p){if(!valid(p)||(valid(m.workPlan)&&p.rev<=m.workPlan.rev))return false;m.workPlan=p;return true;}
 const icon=(d,cls='')=>`<svg aria-hidden="true" class="${cls}" viewBox="0 0 16 16"><path d="${d}"/></svg>`;
 const dot=s=>`<i class="apl-dot" aria-hidden="true">${marks[s]?icon(marks[s]):''}</i>`;
 const mode=(x,m)=>x.status==='running'&&!m.live?'review':x.status;
 function render(m,i){
  const p=m.workPlan;if(!valid(p))return '';
  const n=p.items.length,done=p.items.filter(x=>x.status==='completed').length,all=n===done;
  const choice=choices.get(m),open=choice?.all===all?choice.open:!all;
  const total=en?`${done} of ${n} completed`:`Выполнено ${done} из ${n}`;
  const rows=p.items.map(x=>{
   const s=mode(x,m),name=labels[s],state=['review','failed','waiting','skipped'].includes(s)?`<small>${name}</small>`:`<span class="apl-sr">${name}</span>`;
   const evidence=s==='completed'?`<details class="apl-proof" data-key="${esc(m.id+':plan:'+x.id)}"${OPEN.has(m.id+':plan:'+x.id)?' open':''}><summary aria-label="${t('Подтверждение','Evidence')}: ${esc(x.text)}" data-core-tip="${t('Показать действие','Show action')}">${icon('M6 3l5 5-5 5')}</summary><code>#${x.proof.seq} · ${esc(x.proof.tool)}${/^(computer_run|run_python)$/.test(x.proof.tool)?' · exit 0':''}</code></details>`:'';
   return `<li class="apl-${s}">${dot(s)}<div class="apl-task"><bdi>${esc(x.text)}</bdi>${state}${x.added&&s==='pending'?`<small class="apl-new">${t('Добавлено','Added')}</small>`:''}</div>${evidence}</li>`;
  }).join('');
  const status=all?total:p.title;
  return `<details class="apl${all?' apl-all':''}" data-apl="${i}"${open?' open':''}><summary>${all?dot('completed'):icon('M2 4.5l1.2 1.2L6 2.8M8.3 4.5H14M2 11l1.2 1.2L6 9.3M8.3 11H14','apl-list')}<strong dir="auto">${esc(status)}</strong>${all?'':`<span class="apl-count" aria-live="polite"><span class="apl-sr">${total}</span><span aria-hidden="true">${done} / ${n}</span></span>`}${icon('M3 6l5 5 5-5','apl-arrow')}</summary><div class="apl-body">${all?`<div class="apl-title" dir="auto">${esc(p.title)}</div>`:''}<ol>${rows}</ol>${all?'':`<progress aria-label="${t('Ход выполнения','Progress')}" value="${done}" max="${n}"></progress>`}</div></details>`;
 }
 document.addEventListener('toggle',e=>{const box=e.target;if(!box.isConnected||!box.matches?.('details[data-apl]'))return;const m=cur()?.msgs[Number(box.dataset.apl)];if(m?.workPlan)choices.set(m,{open:box.open,all:box.classList.contains('apl-all')});},true);
 function restore(m,row){
  if(m.live||m.id!==row.mid||m.taskId!==row.taskId||!accept(m,row.workPlan))return;
  // Called only after the task card validated ownership and message identity.
  if(cur()?.msgs.includes(m)){renderChat();toBottom();}
 }
 return {accept,render,restore};
})();
