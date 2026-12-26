// Разговор на экране: сообщения, действия модели, план, подтверждения и правки.
import { inside, me } from '../api';
import { t, type Key } from '../i18n';
import { $, el, icon, toast } from '../ui';
import { copy, Markdown } from './md';
import * as run from './run';
import { editsOf, textOf, type Chat, type Msg, type Part, type ToolPart } from './types';

export interface Actions {
  open: (path: string, line?: number) => void; diff: (id: number) => void; edits: (mid: string) => void; preview: (port: number) => void;
  retry: (m: Msg) => void; edit: (m: Msg) => void; more: () => void; runPlan: () => void; undo: (m: Msg) => void; suggest: (text: string) => void;
}
let act: Actions, chat: Chat | null = null;
const box = () => $('talk');
const views = new Map<string, View>();

export const ago = (ms: number) => (ms < 1000 ? t('lessSec') : ms < 60000 ? t('sec', { n: Math.round(ms / 1000) }) : t('min', { n: Math.floor(ms / 60000), s: Math.round((ms % 60000) / 1000) }));
const home = (p = '') => p.replace(/^(?:\/home\/premier\/?|~\/?)/, '');
export const local = (p: string) => { const x = home(p), f = chat?.folder; return f && inside(x, f) ? x.slice(f.length + 1) || x : x || '~'; };

/* ---------- одно действие ---------- */
const ICON: [RegExp, string][] = [[/run$|python/, 'terminal'], [/read|list/, 'eye'], [/write|edit|mkdir|move/, 'pen'], [/delete/, 'trash'], [/web_search/, 'search'], [/page|browser|publish|preview/, 'globe'], [/image/, 'image'], [/check|verify/, 'check']];
export function describe(p: ToolPart): [string, string, boolean] { // [что сделано, с чем, моноширинно]
  const a = p.a ?? {}, path = local(a.path ?? a.from ?? ''), e = p.edit?.kind;
  switch (p.name) {
    case 'computer_run': return [t('did.run'), (a.command ?? '').replace(/^cd "?[^&"]+"? && /, '').split('\n')[0]!, true];
    case 'computer_read': return [t('did.read'), path + (a.start_line ? `:${a.start_line}–${a.end_line ?? ''}` : ''), true];
    case 'computer_list': return [t('did.list'), path, true];
    case 'computer_write': return [t(e === 'edit' ? 'did.rewrite' : 'did.write'), path, true];
    case 'computer_edit': return [t('did.edit'), path, true];
    case 'computer_mkdir': return [t('did.mkdir'), path, true];
    case 'computer_move': return [t('did.move'), path + ' → ' + local(a.to ?? ''), true];
    case 'computer_delete': return [t('did.delete'), path, true];
    case 'computer_preview': return [t('did.preview'), a.port ? ':' + a.port : '', true];
    case 'computer_publish': return [t('did.publish'), path, true];
    case 'web_search': return [t('did.search'), a.q ?? a.query ?? '', false];
    case 'fetch_page': case 'view_page': return [t('did.page'), a.q ?? a.url ?? '', false];
    case 'run_python': return [t('did.python'), (a.code ?? '').split('\n')[0]!, true];
    case 'generate_image': return [t('did.image'), a.q ?? '', false];
    case 'project_check': case 'check_html': return [t('did.check'), '', false];
    case 'verify_files': return [t('did.verify'), '', false];
    case 'browser_confirm': return [t('did.confirm'), a.q ?? '', false];
  }
  return [p.name.startsWith('browser') ? t('did.browser') : t('did.other'), a.q ?? p.name.replace(/_/g, ' '), false];
}
const stateText = (p: ToolPart) => (p.st === 'err' ? (p.code ? t('exit', { n: p.code }) : t('failed')) : p.st === 'no' ? t('declined') : p.st === 'stop' ? t('stopped') : p.st === 'skip' ? t('skipped') : p.ms != null && p.ms >= 1000 ? ago(p.ms) : '');
function detail(p: ToolPart) {
  const a = p.a ?? {}, out: Node[] = [], pre = (s: string, cls = '') => el('pre', { class: cls, tabindex: '0' }, s);
  if (p.name === 'computer_run') out.push(pre('$ ' + (a.command ?? ''), 'cmd')); else if (p.name === 'run_python') out.push(pre(a.code ?? '', 'cmd'));
  if (p.name === 'computer_edit' && !p.edit && a.old != null) out.push(pre(a.old.split('\n').map((l) => '− ' + l).join('\n') + '\n' + (a.new ?? '').split('\n').map((l) => '+ ' + l).join('\n')));
  if (p.img) out.push(el('img', { class: 'shot', src: p.img, alt: t('pageShot'), loading: 'lazy', onerror: (e: Event) => (e.target as HTMLElement).remove() }));
  if (p.out && !(p.edit && p.st === 'ok')) out.push(pre(p.out));
  if (!out.length) out.push(el('p', { class: 'dim' }, p.st === 'run' ? t('stillRuns') : t('noOutput')));
  return out;
}
function stepRow(p: ToolPart, wasOpen: boolean) {
  const [verb, what, mono] = describe(p), info = stateText(p);
  const sum = el('summary', {}, el('span', { class: 'dot ' + p.st, 'aria-hidden': 'true' }, p.st === 'run' ? null : icon(p.st === 'err' || p.st === 'no' ? 'close' : ICON.find(([r]) => r.test(p.name))?.[1] ?? 'spark')),
    el('span', { class: 'verb' }, verb), el('span', { class: mono ? 'what mono' : 'what' }, what),
    p.edit && (p.edit.add || p.edit.del) ? el('button', { type: 'button', class: 'pm', title: t('showDiff'), onclick: (e: Event) => { e.preventDefault(); act.diff(p.edit!.id); } }, el('b', {}, '+' + p.edit.add), el('i', {}, '−' + p.edit.del)) : null,
    p.name === 'computer_preview' && p.st === 'ok' && Number(p.port ?? p.a?.port) ? el('button', { type: 'button', class: 'btn sm', onclick: (e: Event) => { e.preventDefault(); act.preview(Number(p.port ?? p.a!.port)); } }, t('openSite')) : null,
    p.url && /^(?:https?:\/\/|\/)/.test(p.url) ? el('a', { class: 'btn sm', href: p.url, target: '_blank', rel: 'noopener noreferrer' }, t('openSite')) : null,
    info && el('span', { class: 'info' }, info));
  const d = el('details', { class: 'step ' + p.st, open: wasOpen }, sum), fill = () => { if (d.open && d.childElementCount === 1) d.append(el('div', { class: 'detail' }, ...detail(p))); };
  d.addEventListener('toggle', fill); fill();
  return d;
}
function askCard(p: ToolPart) {
  const [verb, what, mono] = describe(p), card = el('div', { class: 'askcard', role: 'group', 'aria-label': t('needOk') });
  const say = (ok: boolean, always = false) => { for (const b of card.querySelectorAll('button')) b.disabled = true; void run.decide(p, ok, always).then((done) => { if (!done) toast(t('askGone'), true); }); };
  card.append(el('p', {}, el('b', {}, t('needOk')), el('span', {}, p.why === 'web' ? t('whyWeb') : p.name === 'computer_publish' ? t('whyPublish') : '')), el('div', { class: mono ? 'askwhat mono' : 'askwhat' }, verb + ' ' + (p.name === 'computer_run' ? p.a?.command ?? '' : what)),
    el('div', { class: 'btns' }, el('button', { type: 'button', class: 'btn pri', onclick: () => say(true) }, t('allow')), !p.web && p.name !== 'computer_publish' && el('button', { type: 'button', class: 'btn', onclick: () => say(true, true) }, t('allowAll')), el('button', { type: 'button', class: 'btn', onclick: () => say(false) }, t('deny'))));
  return card;
}
function groupTitle(list: ToolPart[]) {
  const n = { run: 0, read: 0, edit: 0, web: 0, other: 0 }, files = new Set<string>();
  for (const p of list) { if (/run$|python/.test(p.name)) n.run++; else if (/read|list/.test(p.name)) n.read++; else if (/write|edit|move|delete|mkdir/.test(p.name)) { if (p.edit) files.add(p.edit.path); else n.edit++; } else if (/web|page|browser/.test(p.name)) n.web++; else n.other++; }
  const say = (k: Key, v: number) => (v ? t(k, { n: v }) : ''); const s = [say('sum.edit', files.size + n.edit), say('sum.run', n.run), say('sum.read', n.read), say('sum.web', n.web), say('sum.other', n.other)].filter(Boolean).join(' · ');
  return s;
}

/* ---------- части ответа ---------- */
interface Piece { el: HTMLElement; update: (parts: Part[], live: boolean) => void }
function textPiece(m: Msg): Piece { const md = new Markdown({ open: (p, l) => act.open(p, l) }); return { el: md.el, update: ([p], live) => { if (p?.k === 'text') md.set(p.t, m.src); md.el.classList.toggle('typing', live); } }; }
function thinkPiece(): Piece {
  const label = el('span', {}), body = el('div', { class: 'thought' }), d = el('details', { class: 'think' }, el('summary', {}, icon('chevron'), label), body); let text = '';
  const fill = () => { if (d.open && body.textContent !== text) { const end = body.scrollHeight - body.scrollTop - body.clientHeight < 40; body.textContent = text; if (end) body.scrollTop = body.scrollHeight; } };
  d.addEventListener('toggle', fill);
  return { el: d, update: ([p], live) => { if (p?.k !== 'think') return; text = p.t.trim(); label.textContent = p.ms != null && !live ? t('thought', { p: ago(p.ms) }) : t('thinking'); d.classList.toggle('live', live); fill(); } };
}
function toolsPiece(): Piece {
  const title = el('span', {}), sum = el('summary', {}, icon('chevron'), title), body = el('div', { class: 'steps' }), d = el('details', { class: 'group', open: true }, sum, body);
  const rows: { key: string; el: HTMLDetailsElement }[] = []; let touched = false, done = false;
  sum.addEventListener('click', () => { touched = true; });
  return { el: d, update: (parts, live) => {
    const list = parts as ToolPart[];
    list.forEach((p, i) => {
      const key = [p.st, p.ms, p.cid, p.edit?.id, p.edit?.undone, p.out?.length, p.img, JSON.stringify(p.a ?? '').length].join('|'), old = rows[i]; if (old?.key === key) return;
      const row = stepRow(p, !!old?.el.open); if (old) old.el.replaceWith(row); else body.append(row); rows[i] = { key, el: row };
    });
    title.textContent = groupTitle(list); d.classList.toggle('few', list.length < 3);
    if (!live && !done) { done = true; if (!touched && list.length > 2) d.open = false; } // закончилось — сворачиваем в одну строку
  } };
}
function staticPiece(make: (p: Part) => HTMLElement): Piece { const w = el('div', { class: 'piece' }); let key = ''; return { el: w, update: ([p]) => { const k = JSON.stringify(p); if (k !== key) { key = k; w.replaceChildren(make(p!)); } } }; }
const PIECES: Record<string, (m: Msg) => Piece> = {
  text: textPiece, think: thinkPiece, tool: toolsPiece, ask: () => staticPiece((p) => askCard(p as ToolPart)),
  note: () => staticPiece((p) => el('p', { class: 'usernote' }, icon('chat'), (p as { t: string }).t)),
  info: () => staticPiece((p) => el('p', { class: 'infoline' + ((p as { bad?: boolean }).bad ? ' bad' : '') }, (p as { t: string }).t)),
  img: () => staticPiece((p) => { const x = p as { url: string; alt: string }; return el('a', { href: x.url, target: '_blank', class: 'pic' }, el('img', { src: x.url, alt: x.alt || t('image'), loading: 'lazy' })); }),
  ctx: () => staticPiece((p) => { const x = p as { n: number; t: string }, md = new Markdown({ open: (q, l) => act.open(q, l) }); md.set(x.t); return el('details', { class: 'squeezed' }, el('summary', {}, el('span', {}, t('compacted', { n: x.n }))), el('p', { class: 'dim' }, t('compactedHint')), md.el); }),
};

/* ---------- сообщение ---------- */
class View {
  readonly el: HTMLElement; private pieces: { type: string; p: Piece }[] = [];
  private body = el('div', { class: 'body' }); private foot = el('div', { class: 'foot' }); private plan = el('div', { class: 'plan', hidden: true }); private wait = el('div', { class: 'wait', role: 'status' });
  private footKey = ''; private planKey = ''; private timer = 0;
  constructor(readonly m: Msg) {
    if (m.r === 'u') { this.el = this.user(); return; }
    this.el = el('article', { class: 'msg bot' + (m.sys ? ' sys' : ''), 'aria-label': 'Premier' }, this.plan, this.body, this.wait, this.foot);
  }
  private user() {
    const m = this.m, text = el('div', { class: 'said' }, m.t), long = m.t.length > 1400 || m.t.split('\n').length > 18;
    const files = [...(m.images ?? []).map((src) => el('img', { src, alt: t('image'), class: 'thumb' })), ...[...new Set([...(m.files ?? []).map((f) => f.name), ...(m.up ?? []).map((p) => p.split('/').pop()!)])].map((n) => el('span', { class: 'chip' }, icon('file'), n))];
    if (long) text.classList.add('long');
    return el('article', { class: 'msg user', 'aria-label': me.name }, files.length ? el('div', { class: 'att' }, ...files) : null, m.t ? text : null, long && el('button', { type: 'button', class: 'link unfold', onclick: (e: Event) => { text.classList.remove('long'); (e.target as HTMLElement).remove(); } }, t('showAll')),
      el('div', { class: 'foot' }, tip('copy', t('copy'), (b) => copy(m.t, b)), tip('pen', t('editMsg'), () => act.edit(m))));
  }
  update() {
    const m = this.m; if (m.r === 'u') return;
    const live = run.running(chat!.id) === m, parts = m.parts?.length ? m.parts : m.t ? [{ k: 'text', t: m.t } as Part] : [];
    const groups: { type: string; parts: Part[] }[] = [];
    for (const p of parts) {
      const type = p.k === 'tool' && p.st === 'ask' ? 'ask' : p.k; if (type === 'text' && !(p as { t: string }).t.trim()) continue; if (type === 'think' && !(p as { t: string }).t.trim()) continue;
      const g = groups.at(-1); if (type === 'tool' && g?.type === 'tool') g.parts.push(p); else groups.push({ type, parts: [p] });
    }
    groups.forEach((g, i) => {
      let x = this.pieces[i];
      if (x?.type !== g.type) { const p = PIECES[g.type]!(m); if (x) x.p.el.replaceWith(p.el); else this.body.append(p.el); this.pieces[i] = x = { type: g.type, p }; }
      x.p.update(g.parts, live && i === groups.length - 1);
    });
    for (const x of this.pieces.splice(groups.length)) x.p.el.remove();
    this.drawPlan(live); this.drawWait(live, groups.at(-1)?.type); this.drawFoot(live);
  }
  private drawPlan(live: boolean) {
    const p = this.m.plan, key = JSON.stringify([p, live]); if (key === this.planKey) return; this.planKey = key; this.plan.hidden = !p; if (!p) return;
    const done = p.items.filter((i) => i.status === 'completed').length;
    this.plan.replaceChildren(el('details', { open: live || done < p.items.length }, el('summary', {}, icon('list'), el('b', {}, p.title), el('span', { class: 'info' }, `${done}/${p.items.length}`)),
      el('ol', {}, ...p.items.map((i) => el('li', { class: i.status === 'running' && !live ? 'review' : i.status }, el('span', { class: 'mark' }, i.status === 'completed' ? icon('check') : null), i.text)))));
  }
  private drawWait(live: boolean, last?: string) {
    const m = this.m, quiet = live && (m.cancelled || m.wait || !last || last === 'tool' || last === 'info' || last === 'note'); clearInterval(this.timer); this.wait.hidden = !quiet; if (!quiet) return;
    const from = m.wait?.at ?? Date.now(), draw = () => { const s = Math.round((Date.now() - from) / 1000); this.wait.lastElementChild!.textContent = (m.cancelled ? t('stopping') : m.wait?.q || t('working')) + (s > 2 ? ' · ' + ago(s * 1000) : ''); };
    this.wait.replaceChildren(el('span', { class: 'pulse', 'aria-hidden': 'true' }), el('span', {})); draw(); this.timer = window.setInterval(() => { if (!this.wait.isConnected) clearInterval(this.timer); else draw(); }, 1000);
  }
  private drawFoot(live: boolean) {
    const m = this.m, last = chat!.msgs.at(-1) === m, edits = editsOf(m), key = JSON.stringify([live, last, m.err, m.more, m.cancelled, m.dl, m.src, edits, m.t.length, chat!.mode]); if (key === this.footKey) return; this.footKey = key;
    if (live) { this.foot.replaceChildren(); return; }
    const files = new Map<string, { add: number; del: number }>(); for (const e of edits) { const f = files.get(e.path) ?? { add: 0, del: 0 }; f.add += e.add; f.del += e.del; files.set(e.path, f); }
    const sum = [...files.values()].reduce((a, f) => ({ add: a.add + f.add, del: a.del + f.del }), { add: 0, del: 0 }), dl = (m.dl ?? []).filter((f) => !files.has(home(f.path))), asked = [...chat!.msgs.slice(0, chat!.msgs.indexOf(m))].reverse().find((x) => x.r === 'u');
    const rows: (HTMLElement | null | false | undefined | '')[] = [
      m.err && el('div', { class: 'errbox', role: 'alert' }, el('span', {}, m.err), last && el('button', { type: 'button', class: 'btn sm', onclick: () => act.retry(m) }, icon('reload'), t('retry'))),
      m.cancelled && !m.err && el('p', { class: 'infoline' }, t('youStopped')),
      files.size > 0 && edits.every((e) => e.undone) ? el('p', { class: 'infoline' }, t('editsUndone')) : files.size > 0 && el('div', { class: 'editbox' }, el('button', { type: 'button', class: 'editsum', onclick: () => act.edits(m.id) }, icon('diff'), el('span', {}, t('sum.edit', { n: files.size })), el('span', { class: 'pm' }, el('b', {}, '+' + sum.add), el('i', {}, '−' + sum.del))), el('button', { type: 'button', class: 'btn sm edit', onclick: () => act.undo(m) }, icon('undo'), t('undo'))),
      dl.length ? el('div', { class: 'att' }, ...dl.map((f) => el('a', { class: 'chip', href: '/api/cloud/file?path=' + encodeURIComponent(f.path), download: f.name }, icon('download'), f.name))) : null,
      m.src?.length ? el('details', { class: 'sources' }, el('summary', {}, icon('globe'), t('sources', { n: m.src.length })), el('ol', {}, ...m.src.map((s) => el('li', { value: s.n }, /^https?:/.test(s.url) ? el('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer' }, s.title || s.url) : s.title)))) : null,
      last && m.more && !m.err && el('button', { type: 'button', class: 'btn', onclick: () => act.more() }, icon('play'), t('continue')),
      last && !m.err && !m.cancelled && asked?.mode === 'plan' && textOf(m) ? el('button', { type: 'button', class: 'btn pri', onclick: () => act.runPlan() }, icon('play'), t('runPlan')) : null,
      !m.sys && el('div', { class: 'tools' }, textOf(m) ? tip('copy', t('copy'), (b) => copy(textOf(m), b)) : null, last && !m.err ? tip('reload', t('retry'), () => act.retry(m)) : null, el('span', { class: 'by' }, [m.m, m.effort && m.effort !== 'auto' ? t(('eff.' + m.effort) as Key) : '', m.dur && m.dur > 1000 ? ago(m.dur) : ''].filter(Boolean).join(' · '))),
    ];
    this.foot.replaceChildren(...rows.filter((x): x is HTMLElement => !!x));
  }
}
const tip = (name: string, title: string, on: (b: HTMLElement) => void) => { const b = el('button', { type: 'button', class: 'ib sm', title, 'aria-label': title }, icon(name), name === 'copy' && icon('check')); b.addEventListener('click', () => on(b)); return b; };

/* ---------- лента ---------- */
// Длинный разговор открывается с последних сообщений, более ранние добавляются при прокрутке вверх.
const PAGE = 40; let first = 0;
let stick = true, frame = 0; const dirty = new Set<Msg>();
const toEnd = () => { const b = box(); b.scrollTop = b.scrollHeight; };
export function show(c: Chat | null) {
  const same = chat === c; chat = c; const list = $('msgs');
  if (!same) { views.clear(); list.replaceChildren(); stick = true; first = Math.max(0, (c?.msgs.length ?? 0) - PAGE); }
  if (!c) return; if (first >= c.msgs.length) first = Math.max(0, c.msgs.length - PAGE);
  const ids = new Set(c.msgs.map((m) => m.id)); for (const [id, v] of views) if (!ids.has(id) || !c.msgs.includes(v.m)) { v.el.remove(); views.delete(id); }
  let prev: HTMLElement | null = null;
  for (const m of c.msgs.slice(first)) {
    let v = views.get(m.id); if (!v) views.set(m.id, v = new View(m));
    if (v.el.parentNode !== list || v.el.previousElementSibling !== prev) list.insertBefore(v.el, prev ? prev.nextSibling : list.firstChild);
    v.update(); prev = v.el;
  }
  if (stick) toEnd(); jump();
}
export function repaint(c: Chat, m: Msg) {
  if (c !== chat) return; if (!views.has(m.id)) { show(c); return; }
  dirty.add(m); frame ||= requestAnimationFrame(() => { frame = 0; for (const x of dirty) views.get(x.id)?.update(); dirty.clear(); if (stick) toEnd(); jump(); });
}
const jump = () => { $('jump').hidden = stick || !chat?.msgs.length; };
export function start(a: Actions) {
  act = a; const b = box();
  // Прокрутка вверх отпускает ленту, возврат вниз снова её закрепляет. Рост текста сам по себе решения не меняет.
  let top = 0; b.addEventListener('scroll', () => { const end = b.scrollHeight - b.scrollTop - b.clientHeight; if (b.scrollTop < top - 2 && end > 24) stick = false; else if (end < 24) stick = true; top = b.scrollTop; jump(); }, { passive: true });
  new ResizeObserver(() => { if (stick) toEnd(); }).observe(b);
  const earlier = () => { if (!chat || !first || b.scrollTop > 1200) return; const from = b.scrollHeight - b.scrollTop; first = Math.max(0, first - PAGE); show(chat); b.scrollTop = b.scrollHeight - from; };
  b.addEventListener('scroll', () => { if (!stick) earlier(); }, { passive: true });
  $('jump').addEventListener('click', () => { stick = true; toEnd(); jump(); });
}
export const follow = () => { stick = true; toEnd(); };
