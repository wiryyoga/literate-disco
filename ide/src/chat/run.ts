// Ответ модели: отправка, поток событий, дочитывание после обрыва, остановка и уточнения на ходу.
import { me } from '../api';
import { known, t } from '../i18n';
import { toast } from '../ui';
import * as store from './store';
import { textOf, uid, type Chat, type Model, type Msg, type ToolPart, type ToolState } from './types';

interface Run { chat: Chat; msg: Msg; abort: AbortController; pos: number; fin: boolean; resumed: boolean }
const runs = new Map<string, Run>();
export const running = (id: string) => runs.get(id)?.msg;
export const anyRunning = () => runs.size > 0;
type Done = (chat: Chat, msg: Msg) => void;
const onPaint: ((chat: Chat, msg: Msg) => void)[] = [], onDone: Done[] = [];
export const watchPaint = (fn: (chat: Chat, msg: Msg) => void) => { onPaint.push(fn); };
export const watchDone = (fn: Done) => { onDone.push(fn); };
const paint = (r: Run) => { for (const f of onPaint) f(r.chat, r.msg); };

/* ---------- события → сообщение ---------- */
const STATE: Record<string, ToolState> = { completed: 'ok', failed: 'err', cancelled: 'stop', unknown: 'err', running: 'run' };
const short = (s: unknown, n: number) => { const v = typeof s === 'string' ? s : s == null ? '' : JSON.stringify(s); return v.length > n ? v.slice(0, n) + '…' : v; };
function args(a: Record<string, unknown> = {}) {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(a)) out[k] = short(v, k === 'content' || k === 'code' ? 1500 : 2500);
  return out;
}
const tools = (m: Msg) => m.parts!.filter((p): p is ToolPart => p.k === 'tool');
function addText(m: Msg, s: string) {
  const parts = m.parts!; let p = parts.at(-1);
  if (p?.k === 'think' && p.tag) { // модель прислала размышления внутри текста: <think>…</think>
    p.t += s; const i = p.t.indexOf('</think>'); if (i < 0) return;
    const rest = p.t.slice(i + 8).trimStart(); p.t = p.t.slice(0, i).trim(); p.ms = Date.now() - (p.at ?? Date.now()); delete p.tag;
    if (rest) parts.push({ k: 'text', t: rest });
    return;
  }
  if (p?.k !== 'text') { if (!s.trim()) return; closeThink(m); parts.push(p = { k: 'text', t: '' }); s = s.replace(/^\n+/, ''); }
  p.t += s;
  const open = /^\s*<think>/.exec(p.t); if (open) { const body = p.t.slice(open[0].length); parts[parts.length - 1] = { k: 'think', t: '', at: Date.now(), tag: true }; addText(m, body); }
}
function closeThink(m: Msg) { const p = m.parts!.at(-1); if (p?.k === 'think' && p.at && p.ms == null) { p.ms = Date.now() - p.at; delete p.at; } }

export function apply(chat: Chat, m: Msg, o: any) {
  const parts = m.parts ??= [];
  if (o.s !== 'waiting' && !o.ctx && !o.bill && !o.control) delete m.wait;
  if (o.t) { if (!m.sys) addText(m, o.t); return; }
  if (o.r) { const p = parts.at(-1); if (p?.k === 'think' && !p.tag && p.ms == null) p.t += o.r; else parts.push({ k: 'think', t: o.r, at: Date.now() }); return; }
  if (o.reset) { m.parts = parts.filter((p) => p.k !== 'text'); return; }
  if (o.e) { m.err = String(o.e); return; }
  if (o.tl) {
    const x = o.tl, p = tools(m).find((v) => v.seq === x.seq);
    if (x.tool) { if (!p) { closeThink(m); parts.push({ k: 'tool', name: x.tool, seq: x.seq, st: 'run', at: Date.now() }); } return; }
    if (!p) return;
    if (x.frame?.id) p.img = '/api/chat/frame?id=' + encodeURIComponent(x.frame.id);
    if (x.review) p.out = reviewText(x.review);
    if (x.status) { if (p.st === 'run' || p.st === 'ask') p.st = STATE[x.status] ?? 'err'; if (x.durationMs != null) p.ms = x.durationMs; if (x.exitCode != null) p.code = x.exitCode; delete p.at; }
    return;
  }
  if (o.ag) {
    const x = o.ag; let p = tools(m).findLast((v) => v.name === x.name && !v.cid && v.st === 'run');
    if (!p) { closeThink(m); parts.push(p = { k: 'tool', name: x.name, st: 'run', at: Date.now() }); }
    Object.assign(p, { cid: x.cid, a: args(x.args), st: x.ask ? 'ask' : 'run', ...(x.why ? { why: x.why } : {}) }); return;
  }
  if (o.agres) {
    const x = o.agres, p = tools(m).find((v) => v.cid === x.cid); if (!p) return;
    p.st = x.state === 'run' ? 'run' : x.state === 'ok' ? 'ok' : x.state === 'no' ? 'no' : x.state === 'skipped' ? 'skip' : x.reason === 'cancelled' || x.diagnostics?.reason === 'cancelled' ? 'stop' : 'err';
    if (x.out) p.out = short(x.out, 4000); if (typeof x.url === 'string') p.url = x.url; if (x.port) p.port = Number(x.port); if (x.diagnostics?.exitCode != null) p.code = x.diagnostics.exitCode;
    return;
  }
  if (o.change) { const { seq, ...edit } = o.change, p = tools(m).find((v) => v.seq === seq); if (p) p.edit = edit; return; }
  if (o.bask) {
    const x = o.bask, p = tools(m).find((v) => v.cid === x.cid);
    if (x.done !== undefined) { if (p) p.st = x.done === true ? 'ok' : 'no'; } else parts.push({ k: 'tool', name: 'browser_confirm', cid: x.cid, st: 'ask', web: true, a: { q: short(x.label ?? x.q ?? x.text, 500) } });
    return;
  }
  if (o.run) { const x = o.run, p = tools(m).findLast((v) => v.name === 'run_python'); if (p) { p.a = { code: short(x.code, 4000) }; p.out = short([x.out, x.err].filter(Boolean).join('\n'), 4000); p.code = x.exit; } return; }
  if (o.img?.url) { parts.push({ k: 'img', url: o.img.url, alt: short(o.img.prompt, 300) }); return; }
  if (o.workPlan) { m.plan = { title: o.workPlan.title, items: o.workPlan.items.map((i: any) => ({ id: i.id, text: i.text, status: i.status })) }; return; }
  if (o.ctx) {
    const x = o.ctx; if (x.limit) chat.ctx = { used: x.used, limit: x.limit };
    if (x.compacted) parts.push({ k: 'ctx', n: x.compacted, t: x.digest ?? '' });
    if (x.dropped) parts.push({ k: 'info', bad: true, t: t('ctxDropped', { n: x.dropped }) });
    return;
  }
  if (o.control) {
    const c = o.control; if (c.taskId) m.taskId = c.taskId;
    for (const id of c.sent ?? []) { const q = chat.q?.find((x) => x.id === id); if (q) { parts.push({ k: 'note', t: q.t }); chat.q = chat.q!.filter((x) => x !== q); } }
    return;
  }
  if (o.src) { m.src = o.src.map((x: any) => ({ n: x.n, title: short(x.title, 200), url: x.url })); return; }
  if (o.cfiles) { m.dl = [...(o.cfiles.files ?? [])].slice(0, 8).map((f: any) => ({ path: f.path ?? f.name, name: f.name })); return; }
  if (o.more) { m.more = true; return; }
  if (o.effortFallback) { parts.push({ k: 'info', t: t('effortFallback') }); return; }
  if (o.s) {
    if (o.s === 'waiting') { m.wait = { q: String(o.q ?? ''), at: Date.now() - (Number(o.ms) || 0) }; return; }
    const p = tools(m).at(-1);
    if (o.s === 'limit') parts.push({ k: 'info', t: t('stepsLimit', { n: String(o.q ?? '') }) });
    else if (o.s === 'fail') { if (p && p.st !== 'ok' && p === parts.at(-1)) { p.out ||= String(o.q ?? ''); if (p.st === 'run') p.st = 'err'; } else parts.push({ k: 'info', bad: true, t: String(o.q ?? '') }); }
    else if (p && p.st === 'run' && !p.cid && o.q) p.a = { q: short(o.q, 500) };
  }
}
function reviewText(r: any) {
  return (r.rows ?? []).map((x: any, i: number) => (i ? t('phone') : t('desktop')) + ': ' + (x.issues?.length ? x.issues.map((v: any) => (typeof v === 'string' ? v : v.detail ?? v.kind ?? JSON.stringify(v))).join('; ') : t('noIssues'))).join('\n');
}

/* ---------- запрос ---------- */
const fileText = (m: Msg) => (m.files ?? []).map((f) => `[Файл: ${f.name}]\n${f.text}\n[Конец файла]`).join('\n\n'); // тот же вид, что в чате сайта
function content(m: Msg) {
  let s = [m.up?.length ? `[Premier положил приложенные файлы в облачный компьютер: ${m.up.join(', ')}]` : '', fileText(m), m.t].filter(Boolean).join('\n\n');
  if (!m.images?.length) return s;
  return [{ type: 'text', text: s || 'Что на картинке?' }, ...m.images.map((url) => ({ type: 'image_url', image_url: { url } }))];
}
export function history(c: Chat) {
  return c.msgs.filter((m) => !m.sys).flatMap((m) => {
    if (m.r === 'u') return [{ role: 'user', mid: m.id, content: content(m) }];
    const s = textOf(m); if (!s && !m.parts?.some((p) => p.k === 'tool')) return [];
    return [{ role: 'assistant', mid: m.id, content: s || '(действия без текста)' }];
  });
}
export interface Options { model: Model; effort?: string; compact?: boolean }
const own = { 'X-Premier-Owner': encodeURIComponent(me.id) };

export function start(c: Chat, o: Options) {
  if (runs.has(c.id)) return;
  const mode = c.mode ?? 'agent', m: Msg = { id: uid(), r: 'a', t: '', parts: [], m: o.model.name, sentAt: Date.now(), pendingGen: Date.now(), ...(o.effort ? { effort: o.effort } : {}), ...(o.compact ? { sys: true } : {}) };
  const s = store.settings, cloud = mode === 'chat' ? 'off' : 'on', msgs = history(c);
  const body = {
    model: o.model.id, mid: m.id, runMode: mode === 'chat' ? 'assistant' : 'agent', messages: msgs, ...(o.effort ? { effort: o.effort } : {}),
    thread: { cid: c.id, ...(o.compact ? { compact: true } : {}) }, workspace: { folder: c.folder ? '~/' + c.folder : '~', plan: mode === 'plan' },
    cloudMode: cloud, webMode: s.web, selfcheck: s.check, timeline: 1, planner: 1, control: 1, instructions: s.about,
  };
  c.msgs.push(m);
  const r: Run = { chat: c, msg: m, abort: new AbortController(), pos: 0, fin: false, resumed: false };
  runs.set(c.id, r); store.save(c.id, 0); paint(r);
  void drive(r, JSON.stringify(body));
}
/** Ответ готовился, когда окно закрыли: сервер продолжал работу, дочитываем его с начала. */
export function resume(c: Chat) {
  const m = c.msgs.at(-1); if (!m || m.r !== 'a' || !m.pendingGen || runs.has(c.id)) return;
  m.parts = []; delete m.err; delete m.plan;
  const r: Run = { chat: c, msg: m, abort: new AbortController(), pos: 0, fin: false, resumed: true };
  runs.set(c.id, r); paint(r); store.listChanged(); void drive(r, null);
}

async function read(r: Run, res: Response) {
  const id = res.headers.get('X-Premier-Task-Id'); if (id) r.msg.taskId = id;
  const reader = res.body!.getReader(), dec = new TextDecoder(); let rest = '', quiet = 0;
  // сервер присылает «#kb» каждые 15 с; минута тишины — соединение мертво
  const watch = () => { clearTimeout(quiet); quiet = window.setTimeout(() => void reader.cancel().catch(() => {}), 60000); };
  try {
    for (;;) {
      watch(); const { done, value } = await reader.read();
      const rows = (rest + dec.decode(value, { stream: !done })).split('\n'); rest = done ? '' : rows.pop()!;
      for (const row of rows) {
        if (!row.startsWith('{')) continue;
        const o = JSON.parse(row); r.pos++;
        if (o.fin) { r.fin = true; return; }
        apply(r.chat, r.msg, o);
      }
      paint(r); if (done) return;
    }
  } finally { clearTimeout(quiet); void reader.cancel().catch(() => {}); }
}
const pause = (ms: number, signal: AbortSignal) => new Promise<void>((ok) => { const end = () => { clearTimeout(h); signal.removeEventListener('abort', end); ok(); }, h = setTimeout(end, ms); signal.addEventListener('abort', end, { once: true }); });

async function drive(r: Run, body: string | null) {
  const { signal } = r.abort, m = r.msg; let refused = false;
  if (body != null) {
    try {
      const res = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json', ...own }, body, signal });
      if (res.status === 401) { location.href = '/login'; return; }
      if (res.ok) await read(r, res);
      else { const j = await res.json().catch(() => ({})) as { error?: string; code?: string }; refused = true; m.err = j.code && known('e.' + j.code) ? t(('e.' + j.code) as 'e.other') : j.error || t('e.other', { s: res.status }); }
    } catch (e) { if (!signal.aborted) console.warn(e); }
  }
  // Обрыв: ответ готовится на сервере дальше, читаем с того же места
  for (let fails = 0; !r.fin && !refused && !signal.aborted && fails < 60;) {
    const was = r.pos;
    try {
      const res = await fetch(`/api/chat/resume?g=${encodeURIComponent(m.id)}&from=${r.pos}${m.taskId ? '&taskId=' + encodeURIComponent(m.taskId) : ''}`, { signal });
      if (res.status === 404 && (r.resumed || r.pos || fails > 2)) { if (!r.fin) m.err = t(r.pos ? 'answerCut' : 'answerGone'); break; }
      if (res.ok) await read(r, res);
    } catch { /* связи ещё нет */ }
    if (r.fin) break;
    fails = r.pos > was ? 0 : fails + 1;
    if (fails) { m.wait = { q: t('reconnect'), at: Date.now() }; paint(r); await pause(Math.min(1000 * fails, 5000), signal); }
    if (fails >= 60) m.err = t('answerLost');
  }
  finish(r);
}
function finish(r: Run) {
  const { chat: c, msg: m } = r; runs.delete(c.id);
  closeThink(m); delete m.wait; delete m.pendingGen; m.dur = Date.now() - (m.sentAt ?? Date.now());
  for (const p of tools(m)) { if (p.st === 'run' || p.st === 'ask') p.st = 'stop'; delete p.at; }
  m.t = textOf(m); for (const q of c.q ?? []) delete q.on;
  if (m.sys) { const i = c.msgs.indexOf(m); if (!m.err && !m.parts!.some((p) => p.k === 'ctx')) { c.msgs.splice(i, 1); toast(t('compactEmpty')); } }
  store.save(c.id, 0); store.changed(c.id);
  for (const f of onDone) f(c, m);
}

export async function stop(id: string) {
  const r = runs.get(id); if (!r) return;
  r.msg.cancelled = true; paint(r);
  try { await fetch('/api/chat/stop', { method: 'POST', headers: { 'Content-Type': 'application/json', ...own }, body: JSON.stringify({ mid: r.msg.id, taskId: r.msg.taskId }) }); } catch { /* остановим хотя бы здесь */ }
  setTimeout(() => { if (runs.get(id) === r) r.abort.abort(); }, 4000);
}
/** Уточнение во время работы: модель прочтёт его перед следующим действием. Не успела — уйдёт следующим сообщением. */
export async function note(c: Chat, text: string) {
  const r = runs.get(c.id), item: NonNullable<Chat['q']>[number] = { id: uid(), t: text }; (c.q ??= []).push(item); store.save(c.id); store.changed(c.id);
  if (!r?.msg.taskId || text.length > 4000 || c.mode === 'chat') return;
  const res = await fetch('/api/chat/control', { method: 'POST', headers: { 'Content-Type': 'application/json', ...own }, body: JSON.stringify({ mid: r.msg.id, taskId: r.msg.taskId, op: 'note', id: item.id, text }) }).catch(() => null);
  if (res?.ok && c.q?.includes(item)) { item.on = true; store.changed(c.id); } // передано модели, отозвать уже нельзя
}
export async function decide(p: ToolPart, ok: boolean, always = false) {
  const res = await fetch(p.web ? '/api/browser/decide' : '/api/chat/agent', { method: 'POST', headers: { 'Content-Type': 'application/json', ...own }, body: JSON.stringify({ cid: p.cid, ok, always }) }).catch(() => null);
  return !!res?.ok;
}
