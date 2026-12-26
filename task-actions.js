'use strict';
const {createHash}=require('node:crypto');
const path=require('node:path').posix;
const guarded=new Set(['computer_run','computer_edit','run_python']);
function fingerprint(name,a,source){
  if(!guarded.has(name))return null;
  const fields=name==='run_python'?['python',String(a.code||'')]:name==='computer_run'?
    [source,String(a.command||''),String(a.cwd||'~'),!!a.background]:
    [source,String(a.path||'').replace(/^~\//,''),String(a.old??''),String(a.new??'')];
  return createHash('sha256').update(JSON.stringify([name,...fields])).digest('hex');
}
// Walk only this owner's chain, newest first. Never trust a client-supplied history.
const chain=`WITH RECURSIVE lineage(id,depth) AS (
 SELECT task_id,0 FROM chat_tasks WHERE task_id=? AND uid=?
 UNION ALL SELECT c.parent,l.depth+1 FROM lineage l JOIN chat_task_continuations c ON c.child=l.id
 JOIN chat_tasks t ON t.task_id=c.parent AND t.uid=? WHERE l.depth<64) `;
function guard(db,uid,id){
  const params=[id,uid,uid];
  const history=db.prepare(chain+`SELECT o.status,o.reason,o.exit_code AS code,a.digest,l.depth,o.seq
    FROM lineage l JOIN chat_task_operations o ON o.task_id=l.id
    LEFT JOIN chat_task_actions a ON a.task_id=l.id AND a.seq=o.seq
    WHERE o.tool=? ORDER BY l.depth,o.seq DESC`);
  const file=db.prepare(chain+`SELECT f.stamp FROM lineage l JOIN chat_task_files f ON f.task_id=l.id
    WHERE f.source='cloud' AND f.locator=? ORDER BY l.depth LIMIT 1`);
  const changed=db.prepare(chain+`SELECT 1 FROM lineage l JOIN chat_task_operations o ON o.task_id=l.id
    JOIN chat_task_files f ON f.task_id=o.task_id AND f.seq=o.seq
    WHERE o.tool='computer_edit' AND o.status='completed' AND (l.depth<? OR (l.depth=? AND o.seq>?)) LIMIT 1`);
  const tooDeep=db.prepare(chain+'SELECT 1 FROM lineage WHERE depth=64');
  return (name,args,digest)=>{
    if(!guarded.has(name))return args;
    if(tooDeep.get(...params))throw Error('Слишком длинная история продолжений.');
    const rows=history.all(...params,name);
    if(rows.some(r=>!r.digest && r.status!=='skipped'))throw Error('Нет отпечатка старой операции. Сначала проверьте результат вручную.');
    const matches=rows.filter(r=>r.digest===digest && r.reason!=='replay_guard');
    if(matches.some(r=>['completed','launched'].includes(r.status)))throw Error('Действие уже выполнено или процесс запущен. Не повторяй его.');
    if(matches.length){
      const r=matches[0];
      if(r.status!=='failed'||r.reason!=='exit'||!r.code||!changed.get(...params,r.depth,r.depth,r.seq))
        throw Error('Повтор не разрешён: нет подтверждённой правки после ошибки либо действие отклонено.');
    }
    if(name==='computer_run'){
      if(typeof args.command!=='string'||!args.command.trim()||args.cwd!=null&&typeof args.cwd!=='string'||args.background!=null&&typeof args.background!=='boolean')throw Error('Неверные параметры запуска');
      return {command:args.command,cwd:args.cwd,background:!!args.background};
    }
    if(name==='computer_edit'){
      if(!['path','old','new'].every(k=>typeof args[k]==='string')||!args.old||args.old===args.new)throw Error('Нужна точная правка');
      const rel=args.path.replace(/^~\//,'');
      const saved=file.get(...params,rel);
      if(!saved||path.normalize(rel)!==rel||path.isAbsolute(rel)||rel.startsWith('../'))throw Error('Файл не зарегистрирован в этой задаче');
      return {path:'~/'+rel,old:args.old,new:args.new,expectedStamp:saved.stamp};
    }
    if(typeof args.code!=='string'||!args.code.trim())throw Error('Нужен код Python');
    return {code:args.code};
  };
}
module.exports={fingerprint,guard,guarded};
