'use strict';
// One instance per chat generation. No global index, disk storage or replay writes.
const { createHash } = require('node:crypto');
const MAX_ENTRIES = 128, INPUT = 16384, OUTPUT = 2048;
const counts = () => ({ running: 0, launched: 0, ok: 0, failed: 0, cancelled: 0, timeout: 0, unknown: 0 });

// Only known, specific diagnostics may match across different invocations.
// Keep opaque failures scoped to the exact command. Never infer from exit code alone.
function errorIdentity(source, text, reason, exitCode, commandKey) {
  let body = text.replace(/\r\n/g, '\n').replace(/\x1b\[[0-9;]*m/g, '');
  if (source !== 'python') {
    body = body.replace(/^(?:Код завершения -?\d+ · [\d.]+ с(?: · папка [^\n]*)?|Процесс завершился сразу \(код -?\d+\) в [^\n]+\.)(?:\n|$)/, '');
  }
  body = body.trimEnd();
  if (!body.trim() || body === '(вывода нет)' || body === '(пусто)') return null;
  const last = body.slice(body.lastIndexOf('\n') + 1);
  if (reason === 'exit' && last.length <= 4096) {
    if (exitCode === 127 && source !== 'python') {
      const shell = /^(?:\S+: (?:line )?\d+: )?([^\s:]+): (?:command )?not found$/.exec(last);
      if (shell) return ['missing_command', shell[1]];
    }
    const mod = /^ModuleNotFoundError: No module named '([^']+)'$/.exec(last);
    if (mod) return ['missing_module', mod[1]];
    const diagnostic = body.slice(-4096).split('\n').find(line => line.includes(': fatal error: '));
    const header = /^.+?:\d+(?::\d+)?: fatal error: (.+): No such file or directory$/.exec(diagnostic || '');
    if (header) return ['missing_header', header[1]];
  }
  return ['exact', commandKey, body];
}

function commandKey(source, args) {
  const input = String((source === 'python' ? args.code : args.command) ?? '');
  return createHash('sha256').update(JSON.stringify([source, String(args.cwd ?? ''), !!args.background, input])).digest('hex');
}

const MAX_FAILURES = 3;
const digest = parts => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
// Predict only a simple, direct missing executable. Never group shell scripts,
// pipelines, substitutions or a command that may itself repair the environment.
function directTool(source, args) {
  if (source === 'python') return null;
  const cmd = String(args.command ?? '').trim();
  return /^[a-zA-Z0-9_./+@%-]+(?:[ \t]+[a-zA-Z0-9_./+@%=:,-]+)*$/.test(cmd) ? cmd.split(/[ \t]/, 1)[0] : null;
}
function installer(cmd) {
  return /^(?:sudo\s+)?(?:(?:npm|pnpm|yarn)\s+(?:install|i|ci|add)|(?:python[\d.]*\s+-m\s+)?pip[\d.]*\s+install|apt(?:-get)?\s+install)(?:\s|$)/.test(cmd.trim()) &&
    !/[;&|<>`$\n]/.test(cmd) && !/(?:^|\s)(?:--dry-run|--simulate|--help|-h|-s)(?:\s|$)/.test(cmd);
}

// Diagnostic only. Three consecutive copies, starting in distinct model rounds.
// Compare only bounded digests; no additional command text goes to diagnostics.
const MAX_PERIOD = 8;
function inspection(command) {
  // Unknown successes may be silent writes. Do not treat them as inspections.
  if (!/^[\w./+@%=:, \t-]+$/.test(command)) return false;
  return /^(?:ls|pwd|cat|head|tail|which|whereis|uname|whoami|stat|wc|command -v|git (?:status|diff|log|rev-parse)|python[\d.]* -m pip show)(?:[ \t]|$)/.test(command.trim()) ||
    /^\S+\s+(?:--version|--help|-V)$/.test(command.trim());
}

class CommandHistory {
  #taskId;
  #cacheVersions;
  constructor(taskId,{cacheVersions=false}={}) { this.#taskId = taskId; this.#cacheVersions=cacheVersions; }
  cachedVersion(args,round){
    if(!this.#cacheVersions || this.#closed || args.background || args.cwd || this.#counts.running ||
       !/^(?:gcc|g\+\+|cmake|ninja|x86_64-w64-mingw32-(?:gcc|g\+\+|windres)) --version$/.test(args.command))return null;
    const last=this.#entries.at(-1);
    if(last?.source!=='cloud' || last.state!=='ok' || last.exitCode!==0 || last.background || last.cwd || last.command!==args.command || last.outputTruncated || !last.output || last.versionEpoch!==(this.#epochs.get('cloud')||0))return null;
    this.#observe(round,['cached_version',args.command]);
    return last.output;
  }
  get taskId() { return this.#taskId; }
  #window = [];
  #period = 0;
  #episodes = 0;
  #revision = 0;

  resetProgress() {
    this.#window.length = 0;
    this.#period = 0;
    this.#revision++;
  }

  progress() { return { stalled: !!this.#period, period: this.#period }; }

  #observe(round, parts) {
    if (this.#closed) return;
    if (!Number.isInteger(round) || round < 1 || this.#counts.running) return this.resetProgress();
    const w = this.#window;
    if (w.length && round < w.at(-1).round) this.resetProgress();
    w.push({ round, key: digest(parts) });
    if (w.length > 3 * MAX_PERIOD) w.shift();
    const n = w.length;
    for (let p = 1; 3 * p <= n; p++) {
      if (w[n-3*p].round >= w[n-2*p].round || w[n-2*p].round >= w[n-p].round) continue;
      let i = n - 2*p;
      while (i < n && w[i].key === w[i-p].key) i++;
      if (i === n) {
        if (!this.#period) this.#episodes++;
        this.#period = p;
        return;
      }
    }
    this.#period = 0;
  }

  observeRead(source, name, args, round, state, text) {
    this.#observe(round, [source, name, args.path, args.depth, args.start_line, args.end_line, state, text]);
  }

  observeLimit(source, args, round) {
    this.#observe(round, ['retry_limit', commandKey(source, args)]);
  }


  #attempts = new Map();
  #epochs = new Map();
  #writes = new Map();
  #limited = 0;
  #fileChanges = 0;

  // A successful mutation is evidence of a possible fix, not proof of success.
  // The retry window is local to this generation and executor, not the diagnostic history.
  changed(source, name, args) {
    if (this.#closed || !/^computer_(write|edit|mkdir|move|delete|run)$/.test(name)) return;
    if (name === 'computer_edit' && args.old === args.new) return;
    const path = digest([source, name === 'computer_run' ? 'install' : 'file', args.path ?? args.from ?? args.cwd ?? '']);
    const value = digest([name, args.content, args.old, args.new, args.to, args.command]);
    if (this.#writes.get(path) === value) return;
    this.resetProgress();
    if (name !== 'computer_run') this.#fileChanges++;
    this.#writes.set(path, value);
    if (this.#writes.size > MAX_ENTRIES) this.#writes.delete(this.#writes.keys().next().value);
    this.#epochs.set(source, (this.#epochs.get(source) || 0) + 1);
    for (const [id, attempt] of this.#attempts) if (attempt.source === source) this.#attempts.delete(id);
  }

  #limit(source, args, key) {
    const tool = directTool(source, args);
    const family = tool && digest([source, String(args.cwd ?? ''), !!args.background, tool]);
    let last, count = 0;
    for (const attempt of this.#attempts.values()) {
      if (attempt.key !== key && !(family && attempt.family === family)) continue;
      count = last === attempt.signature ? count + 1 : 1;
      last = attempt.signature;
    }
    if (count < MAX_FAILURES) return null;
    this.#limited++;
    return 'retry_limit';
  }

  checkPython(code, round) {
    const status = this.guard('python', { code });
    if (status === 'retry_limit') this.observeLimit('python', { code }, round);
    if (status === 'retry_limit') throw Error('Запуск Python пропущен: три одинаковые ошибки. Исправь код или причину ошибки.');
    if (status) throw Error('Повторный запуск Python пропущен: предыдущий вызов ещё не завершён.');
  }

  #checks = new Set();
  #probes = new Map();
  #skipped = 0;

  // Synchronous fast path: no await between a free slot and begin(). Reserve
  // while probing a previous launch so parallel retries cannot both start.
  guard(source, args) {
    const key = commandKey(source, args);
    if (this.#closed) return 'unknown';
    if (this.#checks.has(key)) { this.#skipped++; return 'checking'; }
    const item = this.#entries.findLast(row => this.#keys.get(row.seq) === key &&
      (row.state === 'running' || this.#probes.has(row.seq)));
    if (!item) return this.#limit(source, args, key);
    if (item.state === 'running') { this.#skipped++; return 'pending'; }
    const probe = this.#probes.get(item.seq);
    this.#checks.add(key);
    return async signal => {
      let status;
      try { if (!signal?.aborted && probe) status = await probe(signal); }
      catch { /* An unreachable runner is not evidence of exit. */ }
      finally { this.#checks.delete(key); }
      if (!this.#closed && !signal?.aborted && status === 'exited') {
        this.#probes.delete(item.seq);
        return null;
      }
      this.#skipped++;
      return status === 'active' ? 'active' : 'unknown';
    };
  }

  #entries = [];
  #keys = new Map();
  #repeats = 0;
  #errors = new Map();
  #errorRepeats = 0;
  #counts = counts();
  #total = 0;
  #closed = false;

  // Called after permission checks. Each dispatch gets a separate completion handle.
  begin({ cid, source, args, round }) {
    if (this.#closed) return () => {};
    const input = String((source === 'python' ? args.code : args.command) ?? '');
    const cwd = String(args.cwd ?? '');
    const epoch = this.#epochs.get(source) || 0;
    const tool = directTool(source, args);
    const family = tool && digest([source, cwd, !!args.background, tool]);
    if (this.#counts.running) this.resetProgress();
    const revision = this.#revision;
    const inspect = source !== 'python' && inspection(input);
    const seq = ++this.#total;
    // Compare full inputs before truncation. Do not normalize shell quoting,
    // whitespace, Python indentation or paths. A match is not a loop verdict.
    const background = !!args.background;
    const key = commandKey(source, args);
    let previousSeq = null, priorMatches = 0;
    for (const [id, value] of this.#keys) {
      if (value === key) { previousSeq = id; priorMatches++; }
    }
    if (priorMatches) this.#repeats++;
    const item = {
      previousSeq, priorMatches, previousErrorSeq: null, priorErrorMatches: 0, errorKind: null,
      ...(this.#taskId && { taskId: this.#taskId }), seq, cid: cid || `python-${seq}`, source, round, startedAt: Date.now(),
      command: input.slice(0, INPUT), cwd: cwd.slice(0, 2048), background,
      inputTruncated: input.length > INPUT || cwd.length > 2048, state: 'running',
    };
    if (this.#entries.length >= MAX_ENTRIES) {
      const expired = this.#entries.shift().seq;
      this.#keys.delete(expired);
      this.#errors.delete(expired);
      this.#attempts.delete(expired);
      this.#probes.delete(expired);
    }
    this.#keys.set(seq, key);
    if(this.#cacheVersions) item.versionEpoch=epoch;
    this.#entries.push(item);
    this.#counts.running++;
    const scope = createHash('sha256').update(JSON.stringify([source, cwd, background])).digest('hex');
    const start = performance.now();
    return ({ state, reason, exitCode, pid, signal, output, stderr, probe }) => {
      if (this.#closed || item.state !== 'running') return;
      const text = String(output ?? '');
      const outcome = reason === 'cancelled' || reason === 'timeout' ? reason
        : state === 'ok' ? (pid ? 'launched' : 'ok') : state === 'err' ? 'failed' : 'unknown';
      if (outcome === 'launched' && this.#keys.has(seq)) this.#probes.set(seq, probe || null);
      Object.assign(item, { state: outcome, reason: reason ?? null, exitCode: exitCode ?? null,
        pid: pid ?? null, signal: signal ?? null, durationMs: Math.round(performance.now() - start),
        output: text.slice(0, OUTPUT), outputTruncated: text.length > OUTPUT });
      const current = this.#keys.has(seq) && epoch === (this.#epochs.get(source) || 0);
      if (current && (outcome === 'ok' || outcome === 'launched')) {
        for (const [id, attempt] of this.#attempts) {
          if (attempt.key === key || (family && attempt.family === family)) this.#attempts.delete(id);
        }
        if (outcome === 'ok' && source !== 'python' && installer(input)) {
          this.changed(source, 'computer_run', { command: input, cwd });
        }
      }
      // Only retained, completed failures participate. A late callback must
      // not reinsert an evicted entry. previousErrorSeq follows completion order.
      if (outcome === 'failed' && this.#keys.has(seq)) {
        const detail = errorIdentity(source, String(stderr || text), reason, exitCode, key);
        // No diagnostic: limit only the exact same failed invocation and exit
        // code. Never claim a shared cause or infer a missing tool from 127.
        if (current && !detail && Number.isInteger(exitCode) && exitCode !== 0) {
          this.#attempts.set(seq, { source, key, signature: digest(['silent', key, reason, exitCode, signal]) });
        }
        if (detail) {
          item.errorKind = detail[0];
          const signature = createHash('sha256').update(JSON.stringify([scope, reason, exitCode, signal, detail])).digest('hex');
          for (const [id, value] of this.#errors) {
            if (value === signature) { item.previousErrorSeq = id; item.priorErrorMatches++; }
          }
          if (item.priorErrorMatches) this.#errorRepeats++;
          this.#errors.set(seq, signature);
          if (current) {
            const missing = detail[0] === 'missing_command' && detail[1] === tool;
            // A different diagnostic proves this executable is no longer missing.
            if (family && !missing) {
              for (const [id, old] of this.#attempts) if (old.family === family) this.#attempts.delete(id);
            }
            this.#attempts.set(seq, { source, key, signature, family: missing ? family : null });
          }
        }
      }
      this.#counts.running--;
      this.#counts[outcome]++;
      if (!current || revision !== this.#revision) return;
      if (background || (outcome !== 'failed' && !(outcome === 'ok' && inspect))) {
        this.resetProgress();
        return;
      }
      const signature = this.#errors.get(seq);
      const body = source === 'python' ? text : text.replace(/^(Код завершения -?\d+) · [\d.]+ с/, '$1');
      this.#observe(round, signature ? ['failure', signature] : [key, outcome, reason, exitCode, signal, body]);
    };
  }

  // Internal only. Never add snapshots to the model context, logs or public diagnostics.
  snapshot() { return this.#entries.map(item => ({ ...item })); }
  summary() { return { total: this.#total, fileChanges: this.#fileChanges, noProgressEpisodes: this.#episodes, retryLimited: this.#limited, skippedDuplicates: this.#skipped, repeats: this.#repeats, errorRepeats: this.#errorRepeats, ...this.#counts }; }
  close() { this.resetProgress(); this.#closed = true; this.#attempts.clear(); this.#epochs.clear(); this.#writes.clear(); this.#checks.clear(); this.#probes.clear(); this.#keys.clear(); this.#errors.clear(); this.#entries.length = 0; }
}

async function runPython(history, round, code, execute) {
  history.checkPython(code, round);
  const finish = history.begin({ source: 'python', round, args: { code } });
  try {
    const r = await execute();
    finish({ state: r.exit === 0 ? 'ok' : 'err', reason: r.timeout ? 'timeout' : r.exit === 0 ? null : 'exit',
      exitCode: r.exit, stderr: r.stderr, output: [r.stderr, r.stdout].filter(Boolean).join('\n') });
    return r;
  } catch (e) {
    finish({ state: 'err', reason: 'executor_error', output: e.message });
    throw e;
  }
}
module.exports = { CommandHistory, runPython };
