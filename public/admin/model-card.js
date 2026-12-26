'use strict';
const pickerAdmin=(()=>{
  const names={none:'Выкл.',minimal:'Минимальная',low:'Низкая',medium:'Средняя',high:'Высокая',xhigh:'Максимальная'};
  function multipliers(m){
    const factors=m.effortMultipliers, defaults={none:1,minimal:1,low:1,medium:1,high:1.5,xhigh:2};
    return `<label class="check"><input type="checkbox" data-effort-pricing${factors===false?'':' checked'}> Менять цену запроса в зависимости от глубины рассуждений</label>
      <small class="hint">При выключенной настройке действует базовая цена. С множителем цена округляется вверх до целого сообщения, минимум — 1. При нулевой базовой цене списания нет.</small>
      <div class="grid g3 mt" style="gap:0 14px" data-multipliers>${Object.entries(names).map(([key,label])=>
        `<label class="field"><span>${label} (${key}) · ×</span><input type="number" min="0" step="any" required data-factor="${key}" value="${esc(factors?.[key]??defaults[key])}"></label>`).join('')}</div>`;
  }
  function form(m){
    const c=m.card||{};
    const field=(key,title)=>`<label class="field"><span>${title}</span><textarea data-profile="${key}" maxlength="320" rows="2">${esc(c[key]||'')}</textarea></label>`;
    const score=(key,title)=>`<label class="field"><span>${title} · оценка редакции</span><select data-profile="${key}" class="core-input"><option value="">Не показывать</option>${Array.from({length:10},(_,i)=>`<option value="${i+1}"${c[key]===i+1?' selected':''}>${i+1} / 10</option>`).join('')}</select></label>`;
    const logos = Object.entries(PremierLogos.labels).sort((a,b)=>a[1].localeCompare(b[1],'en'));
    return `<div class="pml-field">
      <span class="pml-preview" data-logo-preview>${PremierLogos.html(m)}</span>
      <label class="field"><span>Логотип модели</span>
        <select data-logo-choice class="core-input"><option value="">Автоматически</option>${logos.map(([key,title])=>`<option value="${key}"${c.logo===key?' selected':''}>${esc(title)}</option>`).join('')}</select>
      </label>
      <small data-logo-caption aria-live="polite"></small>
    </div><details data-profile-box style="padding:14px;border:1px solid var(--core-line-2);border-radius:14px;margin:10px 0 18px">
      <summary style="cursor:pointer;font-weight:550">Карточка модели и глубина рассуждений${S.weekly?' · множители цены':''}</summary>
      <label class="field" style="margin-top:14px"><span>Разработчик · группа в меню</span><input maxlength="48" data-profile="developer" value="${esc(c.developer||'')}" placeholder="Без группы"></label>
      <div class="grid g2" style="gap:0 14px">${field('description','Описание · RU')}${field('descriptionEn','Описание · EN')}${score('intelligence','Интеллект')}${score('speed','Скорость')}</div>
      <div data-levels><p>Доступные уровни Effort · оставьте только поддерживаемые</p><div class="row" style="gap:12px;flex-wrap:wrap;margin:12px 0">${Object.entries(names).map(([v,label])=>`<label class="check"><input type="checkbox" data-level="${v}"${!c.levels||c.levels.includes(v)?' checked':''}>${label}</label>`).join('')}</div>
      <label class="field"><span>По умолчанию</span><select data-default class="core-input"><option value="auto"${m.think!=='effort'&&!c.useDefault?' selected':''}>Авто · как у провайдера</option>${Object.entries(names).map(([v,label])=>`<option value="${v}"${(m.think==='effort'||c.useDefault)&&(c.defaultLevel||'medium')===v?' selected':''}>${label}</option>`).join('')}</select></label>
      ${S.weekly?multipliers(m):''}</div>
      <small class="hint">Контекст, вход и выход загружаются из /models провайдера по точному ID. Ручной ввод отключён. Если провайдер не сообщает значения, в чате не будет чисел. Оценки — не результаты тестов. Пустые поля скрыты.</small>
    </details>`;
  }
  const checked=box=>Array.from(box.querySelectorAll('[data-level]:checked'),e=>e.dataset.level);
  function bind(root){
    root.querySelectorAll('[data-profile-box]').forEach(box=>{
      const form=box.closest('form'),choice=form.querySelector('[data-logo-choice]');
      const preview=()=>{
        const m={modelId:form.elements.modelId.value,name:form.elements.namedItem('name').value,
          card:{developer:box.querySelector('[data-profile="developer"]').value,logo:choice.value}};
        const key=PremierLogos.resolve(m);
        PremierLogos.paint(form.querySelector('[data-logo-preview]'),m);
        form.querySelector('[data-logo-caption]').textContent=choice.value?'Выбрано вручную · '+PremierLogos.labels[key]:
          key==='premier'?'Семейство не определено. Покажем звезду Premier.':'Автоматически · '+PremierLogos.labels[key];
      };
      for(const el of [choice,form.elements.modelId,form.elements.namedItem('name'),box.querySelector('[data-profile="developer"]')])el.addEventListener('input',preview);
      choice.addEventListener('change',preview);preview();
      const mode=box.closest('form').elements.think, select=box.querySelector('[data-default]');
      const enabled=box.querySelector('[data-effort-pricing]'), factors=box.querySelector('[data-multipliers]');
      function update(e){
        let levels=checked(box);
        if (!levels.length && e?.target.matches('[data-level]')) {e.target.checked=true;levels=checked(box);}
        select.options[0].disabled=mode.value==='effort';
        if(enabled)enabled.closest('label').hidden=mode.value!=='effort';
        if(enabled){
          factors.hidden=mode.value!=='effort'||!enabled.checked;
          for(const input of factors.querySelectorAll('[data-factor]')){
            const supported=levels.includes(input.dataset.factor);
            input.closest('label').hidden=!supported;
            input.disabled=mode.value!=='effort'||!enabled.checked||!supported;
          }
        }
        for(const o of select.options)if(o.value!=='auto')o.disabled=!levels.includes(o.value);
        if(!levels.includes(select.value)&&!(select.value==='auto'&&mode.value!=='effort'))select.value=levels.includes('medium')?'medium':levels[0];
      }
      mode.addEventListener('change',update);box.addEventListener('change',update);update();
    });
  }
  function read(form){
    const box=form.querySelector('[data-profile-box]');
    const result={levels:checked(box),defaultLevel:box.querySelector('[data-default]').value};
    const logo=form.querySelector('[data-logo-choice]').value;
    if(logo)result.logo=logo;
    if(result.defaultLevel==='auto')delete result.defaultLevel;else if(form.elements.think.value!=='effort')result.useDefault=true;
    box.querySelectorAll('[data-profile]').forEach(el=>{if(el.value.trim())result[el.dataset.profile]=el.tagName==='SELECT'?Number(el.value):el.value.trim();});
    return result;
  }
  function pricing(form){
    const enabled=form.querySelector('[data-effort-pricing]');
    if(!enabled||form.elements.think.value!=='effort')return {};
    const inputs=form.querySelectorAll('[data-factor]:enabled');
    return {effortMultipliers:enabled.checked?Object.fromEntries(Array.from(inputs,i=>[i.dataset.factor,+i.value])):false};
  }
  return {form,bind,read,pricing};
})();
