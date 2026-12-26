'use strict';
// A checklist is not a replay plan. Its only evidence is an operation of this very task.
const {issue}=require('./task-progress');
const kinds={
 read:/^(?:(?:folder|computer)_(?:list|read)|folder_search)$/,
 change:/^(?:folder|computer)_(?:write|edit|move|rename|mkdir|delete)$/,
 run:/^(?:computer_run|run_python)$/,
 browser:/^(?:browser_\w+|view_page|project_check|computer_preview)$/,
 web:/^(?:web_search|fetch_page|view_page)$/,
 publish:/^computer_publish$/,
 image:/^generate_image$/
};
const states=['pending','running','completed','review','failed','waiting','skipped'];
const item={type:'object',properties:{text:{type:'string',maxLength:140},kind:{type:'string',enum:Object.keys(kinds)}},required:['text','kind'],additionalProperties:false};
const items={type:'array',minItems:1,maxItems:16,items:item};
const fn=(name,description,properties)=>({type:'function',function:{name,description,parameters:{type:'object',properties,required:Object.keys(properties),additionalProperties:false}}});
const TOOLS=[fn('plan_create','Создай план один раз перед работой. Первый пункт запустится сразу. ID с 1.',{title:{type:'string',maxLength:88},items:{...items,minItems:2}}),
 fn('plan_add','Добавь найденные подзадачи в конец текущего плана. Всего до 16.',{items}),
 fn('plan_update','Измени статус одного пункта. completed только у текущего после успешного действия нужного типа, следующий pending начнётся автоматически. Для повтора — running.',{id:{type:'integer',minimum:1,maximum:16},status:{type:'string',enum:states}})];
const NAMES=new Set(TOOLS.map(x=>x.function.name));
const NOTE=`\n\nЖИВОЙ ПЛАН. Для сложной работы из нескольких проверяемых этапов до первого действия вызови plan_create с 2–7 краткими пунктами на языке пользователя. Не планируй простой ответ, разовую команду или итоговый текст. Не пиши копию списка в Markdown, не включай секреты или личные данные. Один этап — один вид результата: read чтение файлов, change изменение файлов, run сборка/тесты командой или Python, browser браузер, web поиск или чтение сайтов, image картинка, publish публикация. Выбирай лишь доступные действия. В плане не бывает разрешений на действия. После проверки результата вызови plan_update(id,status:completed), только если он действительно решает пункт. Последняя операция с начала этапа должна успешно завершиться и соответствовать его типу. Не планируй галочки заранее. Следующий pending активируется автоматически. При сбое используй failed, при сомнениях review, при ожидании человека waiting, для пропуска skipped. Для повторной проверки сначала running, затем новое действие. Новые задачи добавляй plan_add. Совмещай обновления с началом следующей работы в одном раунде, где это уместно. Не повторяй действия ради отметки и не скрывай незаконченные этапы.`;
function expect(value,message='Некорректные параметры плана'){if(!value)throw new Error(message);}
function exact(o,keys){expect(o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k)));}
function clean(s,max){expect(typeof s==='string'&&s.length<=max);s=s.replace(/[\x00-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g,' ').replace(/\s+/g,' ').trim();expect(s.length>0);return s;}
function view(p,active=true){return {title:p.title,rev:p.rev,items:p.items.map(({id,text,kind,status,added,proof})=>({id,text,kind,status:status==='running'&&!active?'review':status,...(added?{added:true}:{}),...(proof?{proof}:{})}))};}
function create(db){
 const read=db.prepare(`SELECT t.status,t.tools,t.mid,p.body FROM chat_tasks t LEFT JOIN chat_task_plans p USING(task_id) WHERE uid=? AND t.task_id=?`);
 // A read-only Chromium observation must not hide the preceding file change.
 const last=db.prepare(`SELECT o.seq,o.tool,o.status,o.reason,o.round,o.exit_code AS exitCode,o.signal,c.incomplete FROM chat_task_operations o LEFT JOIN chat_task_checkpoints c USING(task_id,seq) WHERE o.task_id=? AND o.seq>? AND o.seq<? AND (? != 'change' OR o.tool != 'project_check') AND o.tool NOT IN ('plan_create','plan_add','plan_update') ORDER BY o.seq DESC LIMIT 1`);
 const save=db.prepare(`INSERT INTO chat_task_plans(task_id,body) SELECT task_id,? FROM chat_tasks WHERE task_id=? AND uid=? AND status='running' AND tools=? ON CONFLICT(task_id) DO UPDATE SET body=excluded.body`);
 function load(uid,task){const row=read.get(uid,task);if(!row)return null;return {taskId:task,mid:row.mid,status:row.status,workPlan:row.body?view(JSON.parse(row.body),row.status==='running'):null};}
 // Synchronous; commit is called from the journal insert savepoint. No model-supplied sequence numbers.
 function prepare(uid,task,seq,name,args){
  const r=read.get(uid,task);expect(r?.status==='running'&&r.tools===seq&&NAMES.has(name),'План недоступен');
  const init=name==='plan_create',add=name==='plan_add';expect(init?!r.body:r.body,init?'План уже существует':'Сначала создай план');
  exact(args,init?['title','items']:add?['items']:['id','status']);
  const p=init?{title:clean(args.title,88),items:[],rev:0}:JSON.parse(r.body);
  expect(p.rev<seq);p.rev=seq;
  const running=()=>p.items.find(x=>x.status==='running');
  const start=x=>{if(x){x.status='running';x.after=seq;delete x.proof;}};
  let note='';
  if(init||add){
   expect(Array.isArray(args.items)&&args.items.length>=(init?2:1)&&p.items.length+args.items.length<=16,'Нужно от 2 до 16 пунктов при создании, от 1 при добавлении, до 16 всего');
   for(const v of args.items){exact(v,['text','kind']);expect(typeof v.kind==='string'&&Object.hasOwn(kinds,v.kind));const text=clean(v.text,140);expect(!p.items.some(x=>x.text.toLowerCase()===text.toLowerCase()),'Такой пункт уже есть');p.items.push({id:p.items.length+1,text,kind:v.kind,status:'pending',added:add});}
   if(!running())start(p.items.find(x=>x.status==='pending'));
  }else{
   const x=p.items.find(x=>x.id===args.id),s=args.status;
   expect(x&&states.includes(s),'Проверь ID и статус');
   if(s==='completed'){
    expect(x===running(),'Завершить можно только активный пункт');
    const op=last.get(task,x.after,seq,x.kind);
    const problem=!op||issue(op,{kind:'operation',round:op.round,status:op.status,incomplete:op.incomplete!==0})||!kinds[x.kind].test(op.tool);
    if(problem){x.status='review';note='Завершение не подтверждено: нужна новая успешная операция типа '+x.kind+'. Для повторной проверки начни с running. Не повторяй действия только ради отметки.';}
    else{x.status='completed';x.proof={seq:op.seq,tool:op.tool};}
   }else if(s==='running'){
    const old=running();if(old!==x){if(old)old.status='review';start(x);}
   }else{x.status=s;delete x.proof;}
   if(!running()&&(x.status==='completed'||s==='skipped'))start(p.items.find(y=>y.status==='pending'));
  }
  const snapshot=view(p);
  return {snapshot,reply:JSON.stringify({note,active:running()?.id||null,items:p.items.map(x=>[x.id,x.status,x.kind,x.text])}),commit(){expect(save.run(JSON.stringify(p),task,uid,seq).changes===1,'План не сохранён');}};
 }
 return {load,prepare};
}
module.exports={TOOLS,NAMES,NOTE,create};
