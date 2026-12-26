'use strict';
const taskProgress = require('./task-progress');
// Lifecycle metadata only. No prompts, paths, command output or raw error messages.
const outcomes = new Map([
  ["server_shutdown","interrupted"],["site_limit","failed"],["stream_cut","partial"],
  ['complete','completed'], ['no_progress','partial'], ['needs_clarification','partial'],
  ['budget_limit','partial'], ['length','partial'], ['unverified','partial'], ['empty','failed'],
  ['cancelled','cancelled'], ['orphan_timeout','interrupted'],
  ...['timeout','upstream_error','error','media_error','edit_rejected','repair_error','missing_artifact'].map(k=>[k,'failed'])
]);
// On Linux distinguish a reused PID from the original process, even across boots.
function processStamp(pid) {
  if (process.platform !== 'linux') return '';
  try {
    const fs = require('node:fs');
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const start = stat.slice(stat.lastIndexOf(')')+2).split(' ')[19];
    return fs.readFileSync('/proc/sys/kernel/random/boot_id','utf8').trim() + ':' + start;
  } catch { return ''; }
}
module.exports = function taskStore(db) {
  const instance = require('node:crypto').randomUUID() + '/' + processStamp(process.pid);
  const results = require('./task-results')(db,instance);
  const files = require('./task-files')(db,instance);
  const processes = require('./task-processes')(db);
  const points = require('./task-checkpoints')(db);
  const child=db.prepare(`SELECT c.child FROM chat_task_continuations c JOIN chat_tasks t ON t.task_id=c.parent WHERE t.uid=? AND c.parent=?`);
  const link=db.prepare(`INSERT INTO chat_task_continuations(parent,child)
    SELECT task_id,? FROM chat_tasks WHERE uid=? AND task_id=? AND status IN ('interrupted','partial','failed')`);
  const insert = db.prepare(`INSERT INTO chat_tasks(task_id,uid,mid,instance,pid,status,started_at,updated_at)
    VALUES(?,?,?,?,?,'running',?,?)`);
  const get = db.prepare(`SELECT task_id AS taskId,mid,status,reason,started_at AS startedAt,
    updated_at AS updatedAt,finished_at AS finishedAt,requests,tools FROM chat_tasks WHERE uid=? AND task_id=?`);
  const operations = db.prepare(`SELECT o.seq,o.round,o.tool,o.cid,o.status,o.reason,
    o.exit_code AS exitCode,o.signal,o.started_at AS startedAt,o.finished_at AS finishedAt,
    o.duration_ms AS durationMs FROM chat_task_operations o JOIN chat_tasks t USING(task_id)
    WHERE t.uid=? AND o.task_id=? ORDER BY o.seq`);
  // Sequence numbers are allocated by the server, not by the model. A cancellation
  // can close the task while its last dispatched tool is still returning.
  const append = db.prepare(`INSERT INTO chat_task_operations
    (task_id,seq,round,tool,cid,status,reason,exit_code,signal,started_at,finished_at,duration_ms)
    SELECT task_id,?,?,?,?,?,?,?,?,?,?,? FROM chat_tasks
    WHERE uid=? AND task_id=? AND instance=? AND tools>=?
      AND (status='running' OR (status='cancelled' AND tools=?))
    ON CONFLICT(task_id,seq) DO NOTHING`);
  const update = db.prepare(`UPDATE chat_tasks SET updated_at=max(updated_at,?),
    requests=max(requests,?), tools=max(tools,?), status=?, reason=?,
    finished_at=CASE WHEN ?='running' THEN NULL ELSE max(updated_at,?) END
    WHERE uid=? AND task_id=? AND instance=? AND status='running'`);
  const interrupt = db.prepare(`UPDATE chat_tasks SET status='interrupted',reason=?,
    updated_at=max(updated_at,?),finished_at=max(updated_at,?) WHERE instance=? AND status='running'`);
  function endInstance(key, reason) {
    const now=Date.now(); return interrupt.run(reason,now,now,key).changes;
  }
  return {
    files, results, checkProcesses:processes.check,
    child(uid,id){return child.get(uid,id)?.child;},
    start(uid,id,mid,parent=null) {
      points.atomic(()=>{
        const now=Date.now(); insert.run(id,uid,mid || null,instance,process.pid,now,now);
        if(parent && link.run(id,uid,parent).changes!==1)throw new Error('Invalid continuation');
        points.capture(id,0);
      });
    },
    get(uid,id) {
      // One SQLite snapshot for the task counter and both journals. Keep file
      // system checks outside the snapshot to avoid holding it during I/O.
      let records;
      const task=points.atomic(()=>{
        const row=get.get(uid,id);
        if(row) records=files.read(uid,id);
        return row ? {...row, operations:operations.all(uid,id),checkpoints:points.read(uid,id)} : null;
      });
      if (!task) return null;
      const verified=files.verify(uid,records);
      const fileChecks=require('./task-file-checks')(task,verified);
      return {...task,progress:taskProgress(task),files:verified.files,fileChecks,results:results.get(uid,id)};
    },
    operation(uid,id,op,saveOutputs,launch,digest=null) {
      return points.atomic(()=>{
        const inserted=append.run(op.seq,op.round,op.tool,op.cid,op.status,op.reason,op.exitCode,op.signal,
          op.startedAt,op.finishedAt,op.durationMs,uid,id,instance,op.seq,op.seq).changes;
        if (!inserted) return false;
        if(digest)db.prepare('INSERT INTO chat_task_actions VALUES(?,?,?)').run(id,op.seq,digest);
        if(op.status==='launched' && op.tool==='computer_run')processes.save(id,op.seq,launch);
        const incomplete=saveOutputs?.()===false;
        points.capture(id,op.seq,incomplete);
        return true;
      });
    },
    // Single conditional update: stale callbacks and other owners cannot reopen terminal tasks.
    statusFor(reason) { return outcomes.get(reason); },
    record(uid,id,{requests=0,tools=0},reason=null) {
      const status = reason===null ? 'running' : outcomes.get(reason);
      if (!status) throw new Error('Invalid task outcome');
      const now=Date.now();
      return update.run(now,requests,tools,status,reason,status,now,uid,id,instance).changes===1;
    },
    shutdown() { return endInstance(instance,'server_shutdown'); },
    // Called only on server startup, never when a maintenance script imports db.js.
    // SQLite is local to one host. Leave other running worker processes alone.
    recover() {
      let count=0;
      for (const row of db.prepare("SELECT DISTINCT instance,pid FROM chat_tasks WHERE status='running' AND instance<>?").all(instance)) {
        if (row.pid!==process.pid) {
          try {
            process.kill(row.pid,0);
            const expected = row.instance.split('/')[1], actual = processStamp(row.pid);
            if (!expected || !actual || expected === actual) continue;
          } catch(e) { if(e.code!=='ESRCH') continue; }
        }
        count+=endInstance(row.instance,'server_restart');
      }
      return count;
    }
  };
};
