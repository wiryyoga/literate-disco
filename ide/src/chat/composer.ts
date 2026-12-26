// Поле ввода: текст, вложения, модель, глубина рассуждений, режим, папка проекта и заполненность памяти модели.
import { get, ide, me, post, recall, remember, send, status } from '../api';
import { english, t, type Key } from '../i18n';
import { $, askName, el, icon, toast } from '../ui';
import * as run from './run';
import * as store from './store';
import type { Chat, Mode, Model, Msg } from './types';

export interface Draft { text: string; files: { name: string; text: string }[]; images: string[]; up: string[] }
export interface Hooks { submit: (d: Draft) => void; command: (name: string) => void; folder: (dir: string) => void; mode: (m: Mode) => void }
let hooks: Hooks, chat: Chat | null = null;
const input = () => $<HTMLTextAreaElement>('ask');

/* ---------- модели ---------- */
let models: Model[] = [];
const allowed = (m: Model) => !m.plans?.length || !status.planId || m.plans.includes(status.planId);
export const model = (c = chat): Model | undefined => { const want = c?.model ?? recall('model', ''); return models.find((m) => m.id === want && allowed(m)) ?? models.find((m) => m.def && allowed(m)) ?? models.find(allowed); };
export const effort = (c = chat): string | undefined => { const m = model(c), e = c?.effort ?? recall<Record<string, string>>('efforts', {})[m?.id ?? '']; return e && e !== 'auto' && m?.efforts?.includes(e) ? e : undefined; };
async function loadModels() {
  let next: Model[]; try { next = await get<Model[]>('/api/models'); } catch { return; } // прежний список остаётся
  if (JSON.stringify(next) === JSON.stringify(models)) return;
  models = next; draw();
}

/* ---------- всплывающие панели ---------- */
let pop: HTMLElement | null = null, popFrom: HTMLElement | null = null;
export function closePop() { pop?.remove(); pop = null; popFrom?.setAttribute('aria-expanded', 'false'); popFrom = null; }
function popup(at: HTMLElement, label: string, ...children: (Node | null | false)[]) {
  const again = popFrom === at; closePop(); if (again) return null;
  pop = el('div', { class: 'pop', role: 'dialog', 'aria-label': label }, ...children); popFrom = at; at.setAttribute('aria-expanded', 'true'); document.body.append(pop);
  const r = at.getBoundingClientRect(); pop.style.left = Math.max(8, Math.min(r.left, innerWidth - pop.offsetWidth - 8)) + 'px';
  if (r.top > pop.offsetHeight + 12) pop.style.bottom = innerHeight - r.top + 6 + 'px'; else pop.style.top = Math.min(r.bottom + 6, Math.max(8, innerHeight - pop.offsetHeight - 8)) + 'px';
  pop.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); closePop(); at.focus(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const all = [...pop!.querySelectorAll<HTMLElement>('[role=option]:not([aria-disabled=true])')], i = all.indexOf(document.activeElement as HTMLElement); if (!all.length) return;
    e.preventDefault(); all.at((i + (e.key === 'ArrowDown' ? 1 : -1)) % all.length)?.focus();
  });
  (pop.querySelector<HTMLElement>('input,[aria-selected=true]') ?? pop.querySelector<HTMLElement>('[role=option]'))?.focus();
  return pop;
}
addEventListener('pointerdown', (e) => { if (pop && !pop.contains(e.target as Node) && !popFrom?.contains(e.target as Node)) closePop(); }, true);
const option = (on: boolean, run: () => void, disabled: boolean, ...children: (Node | string | null)[]) => el('button', { type: 'button', role: 'option', 'aria-selected': String(on), 'aria-disabled': disabled ? 'true' : null, class: 'opt-row', onclick: () => { if (!disabled) { closePop(); run(); draw(); } } }, ...children, el('span', { class: 'tick' }, on ? icon('check') : null));
const bars = (label: string, n?: number) => (n ? el('span', { class: 'bars', title: `${label}: ${n}/10` }, label, el('i', { style: `--n:${n}` })) : null);

function modelPop(at: HTMLElement) {
  const cur = model(), list = el('div', { role: 'listbox', class: 'optlist' }), q = el('input', { class: 'inp', type: 'search', placeholder: t('findModel'), 'aria-label': t('findModel') });
  const fill = () => {
    const s = q.value.trim().toLowerCase(), found = models.filter((m) => !s || (m.name + ' ' + (m.card?.developer ?? '')).toLowerCase().includes(s));
    list.replaceChildren(...found.map((m) => option(m === cur, () => { remember('model', m.id); if (chat) { chat.model = m.id; delete chat.effort; store.save(chat.id); } }, !allowed(m),
      m.logo ? el('span', { class: 'pml', 'data-logo': m.logo, 'aria-hidden': 'true' }) : null,
      el('span', { class: 'grow' }, el('b', {}, m.name), el('small', {}, (english && m.card?.descriptionEn) || m.card?.description || m.card?.developer || ''), allowed(m) && (m.card?.intelligence || m.card?.speed) ? el('span', { class: 'marks' }, bars(t('smart'), m.card?.intelligence), bars(t('fast'), m.card?.speed)) : null),
      allowed(m) ? null : el('span', { class: 'badge' }, t('planOnly')))));
    if (!found.length) list.append(el('p', { class: 'dim pad' }, models.length ? t('quickNone') : t('noModels')));
  };
  q.addEventListener('input', fill); fill();
  popup(at, t('model'), models.length > 7 && q, list)?.classList.add('wide');
}
const LEVELS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'];
function effortPop(at: HTMLElement) {
  const m = model(); if (!m) return;
  const levels = LEVELS.filter((x) => m.efforts?.includes(x)), all = ['auto', ...levels], now = effort() ?? 'auto';
  const range = el('input', { type: 'range', min: 0, max: all.length - 1, step: 1, value: all.indexOf(now), 'aria-label': t('effort') }), name = el('b', {}), hint = el('p', { class: 'dim' });
  const set = (save: boolean) => {
    const e = all[Number(range.value)]!; name.textContent = t(('eff.' + e) as Key); hint.textContent = t(('effHint.' + e) as Key); range.setAttribute('aria-valuetext', name.textContent); range.style.setProperty('--at', (Number(range.value) / Math.max(1, all.length - 1)) * 100 + '%');
    if (save) { remember('efforts', { ...recall<Record<string, string>>('efforts', {}), [m.id]: e }); if (chat) { chat.effort = e; store.save(chat.id); } draw(); }
  };
  range.addEventListener('input', () => set(true)); set(false);
  const p = popup(at, t('effort'), el('div', { class: 'effort' }, el('div', { class: 'effhead' }, el('span', {}, t('effort')), name), range, el('div', { class: 'ends' }, el('span', {}, t('faster')), el('span', {}, t('smarter'))), hint)); if (p) range.focus();
}
const MODES: [Mode, string][] = [['agent', 'spark'], ['plan', 'list'], ['chat', 'chat']];
export const mode = (): Mode => { const m = chat?.mode ?? recall<Mode>('mode', 'agent'); return m !== 'chat' && !(status.plan && status.cloud) ? 'chat' : m; };
function modePop(at: HTMLElement) {
  const can = status.plan && status.cloud;
  popup(at, t('mode'), el('div', { role: 'listbox', class: 'optlist' }, ...MODES.map(([m, i]) => option(m === mode(), () => setMode(m), m !== 'chat' && !can, icon(i), el('span', { class: 'grow' }, el('b', {}, t(('mode.' + m) as Key)), el('small', {}, t(('modeHint.' + m) as Key)))))), !can && el('p', { class: 'dim pad' }, t(status.plan ? 'noCloud' : 'noPlan')));
}
export function setMode(m: Mode) { remember('mode', m); if (chat) { chat.mode = m; if (chat.msgs.length) store.save(chat.id); } hooks.mode(m); draw(); }

/* ---------- папка проекта ---------- */
export async function folderPop(at: HTMLElement) {
  if (!status.helper) { toast(t('noHelper'), true); return; }
  const now = chat?.folder ?? recall('folder', ''), list = el('div', { role: 'listbox', class: 'optlist' }, el('p', { class: 'dim pad' }, t('loading')));
  const make = el('button', { type: 'button', class: 'opt-row', onclick: () => { closePop(); void newFolder(); } }, icon('plus'), el('span', { class: 'grow' }, t('newProject')));
  if (!popup(at, t('project'), el('p', { class: 'pophead' }, t('projectHint')), list, status.plan && make)) return;
  let dirs: string[] = []; try { dirs = (await get<{ items: { n: string; d?: boolean }[] }>(ide('tree', { path: '' }))).items.filter((i) => i.d && !i.n.startsWith('.')).map((i) => i.n); } catch { /* папки ещё нет */ }
  if (now && !dirs.includes(now)) dirs.unshift(now);
  const row = (dir: string) => option(dir === now, () => hooks.folder(dir), false, icon(dir ? 'folder' : 'home'), el('span', { class: 'grow' }, dir || t('home')));
  list.replaceChildren(...dirs.map(row), row(''));
}
async function newFolder() {
  const name = await askName(t('newProject'), t('newProjectHint'), t('create')); if (!name) return;
  try { await post(ide('mkdir'), { path: name }); } catch (e) { if ((e as { code?: string }).code !== 'exists') { toast((e as Error).message, true); return; } }
  hooks.folder(name);
}

/* ---------- вложения ---------- */
let draft: Draft = { text: '', files: [], images: [], up: [] }, loading = 0;
async function picture(f: File) {
  const bmp = await createImageBitmap(f), k = Math.min(1, 1568 / Math.max(bmp.width, bmp.height)); if (k === 1 && f.size < 400000 && /png|jpe?g|webp/.test(f.type)) return await new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result as string); r.onerror = no; r.readAsDataURL(f); });
  const c = el('canvas', { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) }), g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.86);
}
export async function attach(files: Iterable<File>) {
  for (const f of files) {
    loading++; draw();
    try {
      if (/^image\/(?!svg)/.test(f.type)) { if (draft.images.length >= 8) throw new Error(t('tooMany')); draft.images.push(await picture(f)); if (!model()?.vision) toast(t('noVision', { p: model()?.name ?? '' })); if (!(status.plan && status.cloud)) continue; }
      if (status.plan && status.cloud) { // модель сможет открыть сам файл. Не в папке проекта: иначе вложение ушло бы в публикацию вместе с сайтом
        const r = await (await send(`/api/cloud/upload?${new URLSearchParams({ uniq: '1', dir: '~/uploads', name: f.name || 'image.png' })}`, { method: 'POST', body: f })).json() as { path?: string }; draft.up.push(r.path ?? f.name);
        if (/^image\/(?!svg)/.test(f.type) || f.size > 60000) continue;
      }
      if (f.size > 400000) { if (!status.plan) throw new Error(t('fileBig', { p: f.name })); continue; }
      const text = await f.text(); if (text.includes('\0') || text.includes('\ufffd')) { if (!status.plan) throw new Error(t('fileBinary', { p: f.name })); continue; }
      draft.files.push({ name: f.name, text });
    } catch (e) { toast((e as Error).message, true); } finally { loading--; draw(); }
  }
}

/* ---------- «/» и «@» ---------- */
const COMMANDS = ['new', 'compact', 'plan', 'agent', 'model', 'effort', 'folder', 'rules', 'undo'] as const;
let sug: { items: { label: string; hint: string; run: () => void }[]; cur: number } | null = null, paths: string[] = [], pathsOf = '', pathsAt = 0;
function drawSug() {
  const b = $('suggest'); b.hidden = !sug?.items.length; if (!sug) return; const cur = sug.cur;
  b.replaceChildren(...sug.items.map((x, i) => el('button', { type: 'button', class: 'sug', role: 'option', id: i === cur ? 'sugCur' : null, 'aria-selected': String(i === cur), onpointerdown: (e: Event) => { e.preventDefault(); x.run(); } }, el('b', {}, x.label), el('span', {}, x.hint)))); b.querySelector('#sugCur')?.scrollIntoView({ block: 'nearest' });
}
function loadPaths(dir: string) { // список приходит позже, чем человек печатает: подсказка строится заново по тому, что в поле сейчас
  if (dir === pathsOf && Date.now() - pathsAt < 15000) return; if (dir !== pathsOf) paths = []; pathsOf = dir; pathsAt = Date.now();
  void send(ide('paths', { base: dir })).then((r) => r.text()).then((s) => { if (dir !== pathsOf) return; paths = s.split('\n').filter(Boolean); suggest(); }, () => {});
}
function suggest() {
  const a = input(), before = a.value.slice(0, a.selectionStart), cmd = /^\/([\p{L}]*)$/u.exec(before), at = /(?:^|\s)@([^\s@]*)$/.exec(before);
  if (cmd) { sug = { cur: 0, items: COMMANDS.filter((c) => c.startsWith(cmd[1]!.toLowerCase()) || t(('cmd.' + c) as Key).toLowerCase().includes(cmd[1]!.toLowerCase())).map((c) => ({ label: '/' + c, hint: t(('cmd.' + c) as Key), run: () => { set(''); hooks.command(c); } })) }; drawSug(); return; }
  if (at && status.helper) {
    const dir = chat?.folder ?? ''; loadPaths(dir);
    const q = at[1]!.toLowerCase(), short = (p: string) => (dir && p.startsWith(dir + '/') ? p.slice(dir.length + 1) : p), hit = paths.map(short).filter((p) => p.toLowerCase().includes(q)).sort((x, y) => Number(!x.split('/').pop()!.toLowerCase().includes(q)) - Number(!y.split('/').pop()!.toLowerCase().includes(q)) || x.length - y.length).slice(0, 8);
    sug = { cur: 0, items: hit.map((p) => ({ label: p.split('/').pop()!, hint: p, run: () => { const s = a.selectionStart - at[1]!.length - 1; a.setRangeText('`' + p + '` ', s, a.selectionStart, 'end'); sug = null; changed(); drawSug(); } })) }; drawSug(); return;
  }
  if (sug) { sug = null; drawSug(); }
}

/* ---------- поле ---------- */
const draftKey = () => 'draft:' + (chat && chat.msgs.length ? chat.id : 'new');
function fit() { const a = input(); a.style.height = 'auto'; a.style.height = Math.min(a.scrollHeight, innerHeight * 0.4) + 'px'; }
function changed() { draft.text = input().value; const all = recall<Record<string, string>>('drafts', {}); if (draft.text) all[draftKey()] = draft.text.slice(0, 20000); else delete all[draftKey()]; remember('drafts', Object.fromEntries(Object.entries(all).slice(-40))); fit(); buttons(); }
export function set(text: string, more?: Partial<Draft>) { input().value = text; if (more) draft = { text, files: [], images: [], up: [], ...more }; sug = null; drawSug(); changed(); draw(); input().focus(); }
function submit() {
  const text = input().value.trim(), d = { ...draft, text }; if (loading || (!text && !d.files.length && !d.images.length && !d.up.length)) return;
  if (!model()) { toast(t('noModels'), true); return; }
  const cmd = /^\/(\w+)$/.exec(text)?.[1]; if (cmd && (COMMANDS as readonly string[]).includes(cmd)) { set(''); hooks.command(cmd); return; }
  draft = { text: '', files: [], images: [], up: [] }; input().value = ''; changed(); draw(); hooks.submit(d);
}
function buttons() {
  const live = !!chat && !!run.running(chat.id), empty = !input().value.trim() && !draft.files.length && !draft.images.length && !draft.up.length, b = $<HTMLButtonElement>('send'), halt = live && empty;
  b.replaceChildren(icon(halt ? 'stop' : 'send')); b.title = t(halt ? 'stop' : live ? 'sendNote' : 'send'); b.setAttribute('aria-label', b.title); b.disabled = !halt && (empty || loading > 0); b.classList.toggle('halt', halt);
  input().placeholder = t(live ? 'askLive' : chat?.msgs.length ? 'askMore' : mode() === 'plan' ? 'askPlan' : mode() === 'chat' ? 'askChat' : 'askFirst');
}
const pick = (id: string, name: string, label: string, caret = true) => { const b = $(id); b.replaceChildren(icon(name), el('span', {}, label), ...(caret ? [icon('down')] : [])); };
export function draw() {
  const m = model(), e = effort(), dir = chat?.folder ?? recall('folder', '');
  $('modelBtn').replaceChildren(...(m?.logo ? [el('span', { class: 'pml', 'data-logo': m.logo, 'aria-hidden': 'true' })] : []), el('span', {}, m?.name ?? t('noModel')), icon('down'));
  pick('effortBtn', 'gauge', t(('eff.' + (e ?? 'auto')) as Key)); $('effortBtn').hidden = !m?.efforts?.length; $('effortBtn').title = t('effort') + ': ' + t(('eff.' + (e ?? 'auto')) as Key);
  pick('modeBtn', MODES.find((x) => x[0] === mode())![1], t(('mode.' + mode()) as Key)); $('modeBtn').dataset.mode = mode();
  pick('folderBtn', dir ? 'folder' : 'home', dir.split('/').pop() || t('home')); $('folderBtn').title = t('project') + ': ~/' + dir; $('folderBtn').hidden = !status.helper || mode() === 'chat';
  const x = (list: unknown[], i: number, label: string, thumb?: string) => el('span', { class: thumb ? 'chip pict' : 'chip' }, thumb ? el('img', { src: thumb, alt: label }) : icon('file'), thumb ? null : label, el('button', { type: 'button', 'aria-label': t('detach', { p: label }), onclick: () => { list.splice(i, 1); draw(); } }, icon('close')));
  $('attached').replaceChildren(...draft.images.map((s, i) => x(draft.images, i, t('image'), s)), ...draft.up.map((p, i) => x(draft.up, i, p.split('/').pop()!)), ...(draft.up.length ? [] : draft.files.map((f, i) => x(draft.files, i, f.name))), ...(loading ? [el('span', { class: 'chip dim' }, t('loading'))] : []));
  const wait = chat?.q ?? []; $('queue').replaceChildren(...wait.map((q) => el('div', { class: 'queued' }, icon('clock'), el('span', {}, q.t), el('small', {}, t(q.on ? 'noted' : 'queued')), q.on ? null : el('button', { type: 'button', class: 'ib sm', title: t('detach', { p: '' }), 'aria-label': t('remove'), onclick: () => { chat!.q = chat!.q!.filter((v) => v !== q); store.save(chat!.id); draw(); } }, icon('close')))));
  meter(); buttons();
}
function meter() {
  const c = chat?.ctx, b = $('ctxBtn'); b.hidden = !c || !chat?.msgs.length; if (!c) return;
  const pct = Math.min(100, Math.round((c.used / c.limit) * 100)); b.style.setProperty('--p', String(pct)); b.classList.toggle('high', pct >= 75); b.title = t('ctxTitle', { p: pct }); b.setAttribute('aria-label', b.title);
}
function ctxPop(at: HTMLElement) {
  const c = chat?.ctx; if (!c) return; const k = (n: number) => (n >= 1000 ? Math.round(n / 1000) + ' ' + t('thousand') : String(n));
  popup(at, t('memory'), el('div', { class: 'effort' }, el('div', { class: 'effhead' }, el('span', {}, t('memory')), el('b', {}, t('ctxOf', { a: k(c.used), b: k(c.limit) }))), el('div', { class: 'fill' }, el('i', { style: `width:${Math.min(100, (c.used / c.limit) * 100)}%` })), el('p', { class: 'dim' }, t('ctxHint')),
    el('button', { type: 'button', class: 'btn sm', disabled: !!run.running(chat!.id), onclick: () => { closePop(); hooks.command('compact'); } }, icon('squeeze'), t('compactNow'))));
}
export function show(c: Chat | null) { chat = c; draft = { text: '', files: [], images: [], up: [] }; input().value = recall<Record<string, string>>('drafts', {})[draftKey()] ?? ''; draft.text = input().value; sug = null; drawSug(); fit(); draw(); }
export const restore = (m: Msg) => set(m.t, { files: [...(m.files ?? [])], images: [...(m.images ?? [])], up: [...(m.up ?? [])] });

export function start(h: Hooks) {
  hooks = h; const a = input(), on = (id: string, fn: (b: HTMLElement) => void) => { const b = $(id); b.setAttribute('aria-haspopup', 'dialog'); b.setAttribute('aria-expanded', 'false'); b.addEventListener('click', () => fn(b)); };
  on('modelBtn', modelPop); on('effortBtn', effortPop); on('modeBtn', modePop); on('folderBtn', (b) => void folderPop(b)); on('ctxBtn', ctxPop);
  $('attachBtn').addEventListener('click', () => $<HTMLInputElement>('attachInput').click());
  $<HTMLInputElement>('attachInput').addEventListener('change', (e) => { const f = e.target as HTMLInputElement, list = [...f.files ?? []]; f.value = ''; void attach(list); });
  $('send').addEventListener('click', () => { if ($('send').classList.contains('halt')) void run.stop(chat!.id); else submit(); });
  a.addEventListener('input', () => { changed(); suggest(); });
  a.addEventListener('blur', () => { sug = null; drawSug(); });
  a.addEventListener('keydown', (e) => {
    if (sug?.items.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = sug.items.length; sug.cur = (sug.cur + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; drawSug(); return; }
      if ((e.key === 'Enter' || e.key === 'Tab') && !e.isComposing) { e.preventDefault(); sug.items[sug.cur]!.run(); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); sug = null; drawSug(); return; }
    }
    if (e.key === 'Tab' && e.shiftKey && status.plan && status.cloud) { e.preventDefault(); setMode(mode() === 'agent' ? 'plan' : 'agent'); return; }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !matchMedia('(pointer:coarse)').matches) { e.preventDefault(); submit(); }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(); }
  });
  a.addEventListener('paste', (e) => { const f = [...e.clipboardData?.files ?? []]; if (f.length) { e.preventDefault(); void attach(f); } });
  const zone = $('talkPane'); zone.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); zone.classList.add('drop'); } });
  zone.addEventListener('dragleave', (e) => { if (!zone.contains(e.relatedTarget as Node)) zone.classList.remove('drop'); });
  zone.addEventListener('drop', (e) => { zone.classList.remove('drop'); if (e.dataTransfer?.files.length) { e.preventDefault(); void attach(e.dataTransfer.files); } });
  addEventListener('resize', fit);
  setInterval(() => { if (!document.hidden) void loadModels(); }, 60000); document.addEventListener('visibilitychange', () => { if (!document.hidden) void loadModels(); });
  return loadModels();
}
export const openModels = () => modelPop($('modelBtn'));
export const openEffort = () => effortPop($('effortBtn'));
export const greeting = () => { const h = new Date().getHours(), name = me.name.split(/[@\s]/)[0] ?? ''; return t(h < 5 ? 'hiNight' : h < 12 ? 'hiMorning' : h < 18 ? 'hiDay' : 'hiEvening', { n: name }); };
