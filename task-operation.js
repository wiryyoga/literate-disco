'use strict';
// The operation row stays metadata-only. The second callback argument carries
// just the UI preview for separate, bounded storage, never the full event.
const reasons = new Set(['timeout','cancelled','spawn_error','signal','exit','executor_error',
  'tool_error','cached_version','retry_limit','pending','checking','active','unknown']);
module.exports = function trackOperation(tool, seq, round, signal, out, save) {
  const startedAt = Date.now(), start = performance.now();
  let cid = null, done = false, terminal, launch;
  function commit(status, reason=null, exitCode=null, sig=null) {
    if (done) return;
    done = true;
    save({seq, round, tool, cid, status, reason,
      exitCode:Number.isSafeInteger(exitCode) ? exitCode : null,
      signal:/^SIG[A-Z0-9]{1,12}$/.test(sig) ? sig : null,
      startedAt, finishedAt:Math.max(startedAt,Date.now()), durationMs:Math.round(performance.now()-start)},terminal,status==='launched'?launch:null);
  }
  function emit(event,processRef) {
    launch=processRef;
    const id = event.ag?.cid ?? event.fs?.cid;
    if (typeof id==='string' && /^[a-f0-9]{18}$/.test(id)) cid=id;
    const a=event.agres, py=event.run;
    if (py) terminal={run:{out:py.out,err:py.err}};
    else if (tool==='computer_run' && a && a.state!=='run') terminal={agres:{out:a.out}};
    if (a && a.state!=='run') {
      const d=a.diagnostics, raw=d?.reason || a.reason;
      let reason=reasons.has(raw) ? raw : null;
      // Older desktop helpers supply an exit heading instead of diagnostics.
      const match=tool==='computer_run' && /^(?:Код завершения |Процесс завершился сразу \(код )(-?\d+)\b/.exec(a.out);
      const code=d?.exitCode ?? (match ? Number(match[1]) : null);
      if (a.state==='no') commit('skipped','declined');
      else if (a.state==='skipped') commit('skipped',reason || 'duplicate');
      else if (a.state==='ok') {
        const launched=tool==='computer_run' && (d?.pid>0 || /^Запущено в фоне \(pid \d+\)/.test(a.out));
        commit(launched?'launched':'completed',null,code);
      } else if (a.state==='err') {
        if (!reason && signal.aborted) reason='cancelled';
        if (!reason && tool==='computer_run' && /^Остановлено: команда шла дольше/.test(a.out)) reason='timeout';
        commit(reason==='cancelled'?'cancelled':'failed',reason || (code ? 'exit':'tool_error'),code,d?.signal);
      } else commit('unknown','unknown');
    } else if (py) {
      if (py.timeout) commit('failed','timeout',py.exit);
      else if (!Number.isInteger(py.exit)) commit('unknown','unknown');
      else commit(py.exit===0?'completed':'failed',py.exit===0?null:'exit',py.exit);
    }
    out(event);
  }
  function finish(result, failure) {
    if (done) return;
    if (signal.aborted || /^(Пользователь остановил ответ|The user stopped the response)/.test(result)) return commit('cancelled','cancelled');
    if (failure) return commit(['retry_limit','pending','declined','replay_guard'].includes(failure)?'skipped':'failed',failure);
    if (/^(Пользователь ОТКЛОНИЛ|The user DENIED)/.test(result)) return commit('skipped','declined');
    if (/^Ошибка: пользователь не ответил/.test(result)) return commit('failed','timeout');
    if (/^(Ошибка|Error):/.test(result)) return commit('failed','tool_error');
    if (tool.startsWith('computer_') || result==null) return commit('unknown','unknown');
    commit('completed');
  }
  return {emit,finish};
};
