// Разговор с моделями сайта. Список — /api/models, тот же, что в чате: модель, добавленная в панели, появляется здесь сама.
// Запрос идёт через /api/chat в режиме «чат», поэтому лимиты и списания общие.
import { ApiError, base, get, lines, post, recall, remember, send } from './api';
import * as docs from './docs';
import { english, t } from './i18n';
import { $, button, el, icon, toast } from './ui';

interface Model { id: string; name: string; plans?: string[] }
interface Message { role: 'user' | 'assistant'; content: string }
const FILE_MAX = 60000, REFRESH = 60000;
let models: Model[] = [], plan = '', talk: Message[] = [], running: { mid: string; ctl: AbortController } | null = null;

/* ---------- модели ---------- */
const allowed = (m: Model) => !m.plans?.length || !plan || m.plans.includes(plan);
export async function loadModels() {
  let list: Model[];
  try { list = await get<Model[]>('/api/models'); } catch { return; } // прежний список остаётся
  if (JSON.stringify(list) === JSON.stringify(models) && models.length) return;
  models = list;
  const s = $<HTMLSelectElement>('model'), want = s.value || recall('model', '');
  s.replaceChildren(...models.map((m) => { const o = new Option(m.name + (allowed(m) ? '' : ` (${t('planOnly')})`), m.id); o.disabled = !allowed(m); return o; }));
  const pick = models.find((m) => m.id === want && allowed(m)) ?? models.find(allowed);
  if (pick) s.value = pick.id;
  $('noModels').hidden = models.length > 0; s.disabled = !models.length; ready();
}

/* ---------- ответ ---------- */
// Текст дописывается по строкам: уже показанное не разбирается заново, поэтому длинный ответ не замедляет страницу.
class Answer {
  private line = document.createTextNode('');
  private out: HTMLElement;
  private code: HTMLElement | null = null;
  private fence = '';
  constructor(private root: HTMLElement) { this.out = root; this.paragraph(); }
  private paragraph() { this.out = el('div', { class: 'txt' }); this.line = document.createTextNode(''); this.out.append(this.line); this.root.append(this.out); }
  private block(name: string) {
    const code = el('code'), pre = el('div', { class: 'codebox' }, el('div', { class: 'codebar' }, el('span', {}, name),
      el('button', { type: 'button', class: 'link', onclick: () => void navigator.clipboard.writeText(code.textContent!).then(() => toast(t('copied'))) }, t('copy')),
      el('button', { type: 'button', class: 'link', onclick: () => { const f = docs.insert(code.textContent!.replace(/\n$/, '')); toast(f ? t('inserted', { p: f }) : t('noFile'), !f); } }, t('insert'))), el('pre', {}, code));
    this.code = this.out = code; this.line = document.createTextNode(''); code.append(this.line); this.root.append(pre);
  }
  add(chunk: string) {
    const parts = chunk.split('\n');
    parts.forEach((part, i) => {
      if (part) this.line.appendData(part);
      if (i < parts.length - 1) this.newline();
    });
  }
  private newline() {
    const s = this.line.data, mark = /^\s*(`{3,}|~{3,})\s*([^`]*)$/.exec(s);
    if (this.code ? mark && !mark[2]!.trim() && mark[1]!.startsWith(this.fence) : mark) {
      this.line.remove();
      if (this.code) { this.code = null; this.paragraph(); } else { this.fence = mark![1]!; this.block(mark![2]!.trim()); }
      return;
    }
    this.line.appendData('\n');
    this.line = document.createTextNode(''); this.out.append(this.line);
  }
  end() { if (this.code && /^\s*[`~]{3,}\s*$/.test(this.line.data)) this.line.remove(); }
  clear() { this.root.replaceChildren(); this.code = null; this.paragraph(); }
}

// Некоторые модели присылают размышления в начале ответа внутри <think>. Возвращает место, где начинается сам ответ.
function answerAt(raw: string) {
  const s = raw.trimStart();
  if (!s.startsWith('<think>')) return '<think>'.startsWith(s) ? Infinity : 0;
  const end = raw.indexOf('</think>'); return end < 0 ? Infinity : end + 8;
}

const instructions = english
  ? 'You are helping inside a code editor. The user’s message may include the open file. Answer briefly and to the point. Put code in fenced blocks and give only the fragment that has to change unless the whole file is requested.'
  : 'Ты помогаешь в редакторе кода. В сообщении может быть открытый файл. Отвечай коротко и по делу. Код давай в блоках ``` и только тот фрагмент, который нужно изменить, если не просят файл целиком.';
function attachment(): string {
  const d = docs.active();
  if (!$<HTMLInputElement>('withFile').checked || d?.kind !== 'text') return '';
  const text = docs.textOf(d), pick = docs.selected();
  if (text.length > FILE_MAX) toast(t('aiCut'));
  return `[Файл: ${d.path}]\n${text.slice(0, FILE_MAX)}\n[Конец файла]\n\n` + (pick && pick.length < 20000 ? (english ? 'Selected fragment:\n' : 'Выделенный фрагмент:\n') + '```\n' + pick + '\n```\n\n' : '');
}
function bubble(role: string) { const e = el('div', { class: 'msg ' + role }); $('talk').append(e); return e; }
const follow = () => { const b = $('talk'); if (b.scrollHeight - b.scrollTop - b.clientHeight < 80) b.scrollTop = b.scrollHeight; };

async function ask() {
  const q = $<HTMLTextAreaElement>('ask'), text = q.value.trim(), model = $<HTMLSelectElement>('model').value;
  if (!text || !model || running) return;
  $('aiHint').hidden = true;
  const mine = { mid: 'ide' + [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join(''), ctl: new AbortController() }; running = mine;
  const file = attachment();
  bubble('user').append(text, file ? el('small', {}, base(docs.active()!.path)) : '');
  q.value = ''; grow(); ready();
  const box = bubble('assistant'), body = el('div'), wait = el('div', { class: 'wait' }, t('loading')), answer = new Answer(body); box.append(body, wait);
  $('talk').scrollTop = $('talk').scrollHeight;
  let raw = '', shown = 0, error = '', fin = false;
  try {
    const r = await send('/api/chat', { method: 'POST', signal: mine.ctl.signal, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, mid: mine.mid, runMode: 'chat', instructions, messages: [...talk.slice(-12), { role: 'user', content: file + text }] }) });
    await lines(r, (o) => {
      if (o.reset) { raw = ''; shown = 0; answer.clear(); } else if (typeof o.t === 'string') {
        raw += o.t;
        const from = Math.max(shown, answerAt(raw)); if (from === Infinity) return;
        wait.remove(); answer.add(raw.slice(from)); shown = raw.length; follow();
      } else if (o.e) error = String(o.e); else if (o.fin) fin = true;
    });
    if (!shown && !error) error = t(fin ? 'aiEmpty' : 'aiDropped');
  } catch (e) { if (!mine.ctl.signal.aborted) error = e instanceof ApiError ? e.message : t('aiDropped'); }
  answer.end(); wait.remove();
  if (error) box.append(el('div', { class: 'err' }, error));
  if (shown) talk.push({ role: 'user', content: text }, { role: 'assistant', content: raw.slice(answerAt(raw)) }); // файл уходит только с последним вопросом: в истории была бы старая версия
  else if (!q.value) { q.value = text; grow(); }
  if (running === mine) running = null;
  ready(); follow();
}
function stop() { if (!running) return; void post('/api/chat/stop', { mid: running.mid }).catch(() => {}); running.ctl.abort(); }

function ready() {
  const b = $<HTMLButtonElement>('send'), on = !!running;
  b.replaceChildren(icon(on ? 'stop' : 'send')); b.title = t(on ? 'stop' : 'send'); b.setAttribute('aria-label', b.title);
  b.disabled = !on && (!$<HTMLTextAreaElement>('ask').value.trim() || !models.length);
}
function grow() { const q = $('ask'); q.style.height = 'auto'; q.style.height = Math.min(q.scrollHeight, 200) + 'px'; }

export function start(planId: string) {
  plan = planId;
  const q = $<HTMLTextAreaElement>('ask');
  q.addEventListener('input', () => { grow(); ready(); });
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); void ask(); } });
  $('send').addEventListener('click', () => { if (running) stop(); else void ask(); });
  $('model').addEventListener('change', () => remember('model', $<HTMLSelectElement>('model').value));
  $('aiBar').append(button('plus', t('newChat'), () => { stop(); talk = []; $('talk').replaceChildren(); $('aiHint').hidden = false; }));
  void loadModels();
  setInterval(() => { if (!document.hidden) void loadModels(); }, REFRESH);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void loadModels(); });
}
