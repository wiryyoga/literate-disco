// Приложение Premier: разговор с моделью в центре; рядом, когда нужны, — правки, файлы, превью и терминал.
import { ApiError, ide, inside, loadStatus, me, post, recall, remember, status } from './api';
import { t, type Key } from './i18n';
import { $, button, confirm, el, icon, splitter, toast } from './ui';
import * as docs from './docs';
import * as tree from './tree';
import * as search from './search';
import * as term from './term';
import * as preview from './preview';
import * as store from './chat/store';
import * as run from './chat/run';
import * as view from './chat/view';
import * as composer from './chat/composer';
import * as edits from './chat/edits';
import * as side from './chat/side';
import { editsOf, uid, type Chat, type Mode, type Msg } from './chat/types';
import './style.css';
import './chat.css';

/* ---------- раскладка ---------- */
type Tab = 'edits' | 'files' | 'preview' | 'term';
const PANEL: Record<Tab, string> = { edits: 'p-edits', files: 'p-files', preview: 'preview', term: 'bottom' }, GO: Record<Tab, string> = { edits: 'goEdits', files: 'goFiles', preview: 'goPreview', term: 'goTerm' };
const ICONS: Record<Tab, string> = { edits: 'diff', files: 'folder', preview: 'play', term: 'terminal' }, LABEL: Record<Tab, Key> = { edits: 'edits', files: 'files', preview: 'preview', term: 'terminal' };
const narrow = matchMedia('(max-width:900px)');
let tab: Tab | '' = '', side0 = recall('side', true), full = false, folder = '';
function layout() {
  const small = narrow.matches;
  $('side').classList.toggle('shut', !side0); $('sideShow').hidden = side0 && !small; $('shade').hidden = !(small && side0);
  $('wb').hidden = !tab; $('wb').classList.toggle('full', full); $('talkPane').inert = small && (!!tab || side0);
  for (const k of Object.keys(PANEL) as Tab[]) { $(PANEL[k]).hidden = tab !== k; $(GO[k]).setAttribute('aria-pressed', String(tab === k)); document.getElementById('wt-' + k)?.setAttribute('aria-selected', String(tab === k)); }
  edits.visible(tab === 'edits'); previewOn(tab === 'preview');
}
let shownPreview = false; const previewOn = (on: boolean) => { if (on !== shownPreview) preview.visible(shownPreview = on); };
function go(x: Tab | '', toggle = false) {
  if (x === 'term' && $<HTMLButtonElement>('goTerm').disabled) { toast(t(status.plan ? 'noCloud' : 'noPlan')); return; }
  tab = toggle && tab === x ? '' : x; if (!tab) full = false; remember('tab', tab); layout(); if (tab === 'term') term.opened(); if (!tab) $('ask').focus();
}
const setSide = (on: boolean) => { side0 = on; if (!narrow.matches) remember('side', on); layout(); };
function sizes() {
  const size = { wb: recall('w.wb', Math.round(innerWidth * 0.42)), left: recall('w.tree', 210) };
  const set = (k: keyof typeof size, key: string, min: number, max: () => number) => (px: number) => { size[k] = Math.round(Math.max(min, Math.min(max(), px))); document.body.style.setProperty('--' + k, size[k] + 'px'); remember(key, size[k]); };
  const w = set('wb', 'w.wb', 340, () => innerWidth * 0.68), l = set('left', 'w.tree', 140, () => Math.max(160, size.wb * 0.6)); w(size.wb); l(size.left);
  splitter($('splitWb'), false, () => size.wb, w, -1); splitter($('splitLeft'), false, () => size.left, l, 1);
}

/* ---------- файлы проекта ---------- */
let waiting: AbortController | null = null; const rewatch = () => waiting?.abort(); // набор открытых папок и файлов стал другим
async function watch() {
  for (;;) {
    if (document.hidden) await new Promise((ok) => document.addEventListener('visibilitychange', ok, { once: true }));
    waiting = new AbortController(); let pause = 100;
    try {
      const r = await post<{ dirs?: Record<string, string>; files?: Record<string, string> }>(ide('changes'), { dirs: tree.revisions(), files: docs.revisions() }, waiting.signal);
      if (r.files) await docs.onDisk(r.files); if (r.dirs && Object.keys(r.dirs).length) await tree.onDisk(r.dirs);
    } catch (e) { if (!waiting.signal.aborted) { pause = 3000; if (!(e instanceof ApiError)) console.error(e); } }
    await new Promise((ok) => setTimeout(ok, pause));
  }
}
const pathOf = (p: string) => { const s = p.trim(); if (/^(~\/|\/home\/premier\/)/.test(s)) return s.replace(/^(~|\/home\/premier)\//, ''); const x = s.replace(/^\.?\//, ''); return folder && !inside(x, folder) ? folder + '/' + x : x; };
async function openPath(p: string, line?: number) {
  if (!status.helper) return; go('files'); showLeft('files'); const d = await docs.open(pathOf(p), line ? { line, from: 0, len: 0 } : undefined); if (d) void tree.revealPath(d.path);
}
const showLeft = (x: 'files' | 'search') => { $('files').hidden = x !== 'files'; $('search').hidden = x !== 'search'; if (x === 'search') $('searchInput').focus(); };
async function useFolder(dir: string) {
  if (dir === folder && $('filesTitle').textContent) return; folder = dir; $('filesTitle').textContent = dir || t('home'); term.setDir(dir); if (!status.helper) return;
  search.setRoot(dir); preview.setRoot(dir); await tree.setRoot(dir);
}

/* ---------- разговор ---------- */
let chat: Chat | null = null;
const title = () => { const live = chat && run.running(chat.id); $('chatTitle').textContent = chat?.msgs.length ? chat.title || t('untitled') : ''; document.title = (live ? '● ' : '') + (chat?.title || 'Premier'); };
function render() {
  const blank = !chat?.msgs.length; document.body.classList.toggle('blank', blank); $('hello').hidden = !blank; if (blank) { $('helloText').textContent = composer.greeting(); $('helloHint').textContent = t(composer.mode() === 'chat' ? 'helloChat' : 'helloAgent'); }
  $('starters').hidden = !blank; view.show(chat); title();
}
function starters() {
  const keys = (composer.mode() === 'chat' ? ['ask1', 'ask2', 'ask3'] : folder ? ['old1', 'old2', 'old3'] : ['new1', 'new2', 'new3']) as Key[];
  $('starters').replaceChildren(...keys.map((k) => el('button', { type: 'button', class: 'starter', onclick: () => composer.set(t((k + 'Text') as Key)) }, t(k))));
}
async function openChat(id: string) {
  if (id && id === chat?.id) { if (narrow.matches) setSide(false); return; }
  let next: Chat | null = null;
  if (id) { try { next = await store.load(id); } catch (e) { toast((e as Error).message, true); if ((e as ApiError).status === 404) await store.loadList(); return; } if (chat?.id === id) return; }
  chat = next ?? store.create(recall('folder', ''), composer.mode()); remember('chat', id); history.replaceState(null, '', id ? '#' + id : location.pathname);
  side.select(id); composer.show(chat); if (!next || next.app === 'ide') await useFolder(chat.folder ?? ''); edits.show(chat); render(); starters(); if (narrow.matches) setSide(false); else $('ask').focus();
  if (chat.msgs.length) run.resume(chat);
}
function launch(compact = false) {
  const c = chat, m = composer.model(); if (!c) return; if (!m) { toast(t('noModels'), true); return; }
  c.mode = composer.mode(); c.model = m.id; const e = composer.effort();
  run.start(c, { model: m, ...(e ? { effort: e } : {}), ...(compact ? { compact: true } : {}) }); view.show(c); view.follow(); composer.draw(); title(); side.select(c.id); remember('chat', c.id); history.replaceState(null, '', '#' + c.id);
}
let sending = false;
function say(d: composer.Draft) {
  const c = chat; if (!c) return; if (sending) { composer.set(d.text, d); return; }
  if (run.running(c.id)) { if (d.images.length || d.files.length || d.up.length) { toast(t('waitFiles'), true); composer.set(d.text, d); return; } void run.note(c, d.text); composer.draw(); return; }
  const m: Msg = { id: uid(), r: 'u', t: d.text, mode: composer.mode(), ...(d.files.length ? { files: d.files } : {}), ...(d.images.length ? { images: d.images } : {}), ...(d.up.length ? { up: d.up } : {}) };
  if (!c.title) { const s = (d.text || d.up[0]?.split('/').pop() || d.files[0]?.name || t('image')).split('\n')[0]!.trim(); c.title = s.length > 60 ? s.slice(0, 59) + '…' : s; }
  if (!c.folder && folder) c.folder = folder;
  c.msgs.push(m); sending = true; void docs.flushAll().catch(() => {}).then(() => { sending = false; if (c === chat) { launch(); render(); } }); render(); // сначала сохраняются правки человека: модель должна видеть их в файлах
}
/** Убирает сообщения начиная с указанного. Правки файлов из убранных ответов можно отменить вместе с ними. */
async function rewind(from: number): Promise<boolean> {
  const c = chat; if (!c || run.running(c.id)) return false; const mids = c.msgs.slice(from).filter((m) => m.r === 'a').map((m) => m.id); await edits.load();
  if (edits.hasEdits(mids) && status.plan && await confirm(t('rewindAsk'), t('rewindYes')) && !await edits.undo(mids, false)) return false;
  c.msgs.splice(from); store.save(c.id); return true;
}
async function retry(m: Msg) { const c = chat!, i = c.msgs.indexOf(m); if (i < 1 || !await rewind(i)) return; launch(m.sys); render(); }
async function editMsg(m: Msg) { const c = chat!, i = c.msgs.indexOf(m); if (run.running(c.id)) { toast(t('stopFirst'), true); return; } if (i < 0 || !await rewind(i)) return; render(); composer.restore(m); }
function command(name: string) {
  switch (name) {
    case 'new': void openChat(''); break;
    case 'compact': if (!chat?.msgs.length) toast(t('compactEmpty')); else if (!run.running(chat.id)) { launch(true); render(); } break;
    case 'plan': case 'agent': composer.setMode(name); break;
    case 'model': composer.openModels(); break;
    case 'effort': composer.openEffort(); break;
    case 'folder': void composer.folderPop($('folderBtn')); break;
    case 'rules': void rules(); break;
    case 'undo': { const m = chat?.msgs.findLast((x) => x.r === 'a'); if (m) void edits.undo([m.id]); break; }
  }
}
async function rules() { // постоянные указания для модели лежат в самом проекте
  if (!status.helper || !status.plan) { toast(t('noPlan')); return; } const path = (folder ? folder + '/' : '') + 'PREMIER.md';
  try { await fetch(ide('file', { path, rev: '' }), { method: 'PUT', body: t('rulesText') }); } catch { /* откроется сообщение об ошибке */ } await openPath('~/' + path);
}
function finished(c: Chat, m: Msg) {
  if (c === chat) { render(); composer.draw(); preview.touched(); } title();
  const next = c.q?.length && !m.err && !m.cancelled ? c.q.shift() : null; // не успевшее уточнение становится следующим сообщением
  if (next) { if (!c.q!.length) delete c.q; c.msgs.push({ id: next.id, r: 'u', t: next.t, mode: c.mode ?? 'agent' }); const md = composer.model(c), e = composer.effort(c); if (md) { run.start(c, { model: md, ...(e ? { effort: e } : {}) }); if (c === chat) { render(); view.follow(); composer.draw(); } return; } store.save(c.id); }
  if (document.hidden && store.settings.notify && 'Notification' in window && Notification.permission === 'granted') { const n = new Notification(c.title || 'Premier', { body: m.err || t('finishedNote'), icon: '/icon-p-amber.svg', tag: c.id }); n.onclick = () => { focus(); void openChat(c.id); n.close(); }; }
}

/* ---------- настройки ---------- */
const theme = () => { const v = store.settings.theme; if (v === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = v; };
function openSettings() {
  const s = store.settings, d = el('dialog', { class: 'dlg settings' }), sel = <K extends 'web' | 'theme'>(k: K, list: [string, Key][], after = () => {}) => { const e = el('select', { class: 'sel', 'aria-label': t(('set.' + k) as Key) }, ...list.map(([v, l]) => el('option', { value: v, selected: s[k] === v }, t(l)))); e.addEventListener('change', () => { store.setting(k, e.value as never); after(); }); return el('label', { class: 'set' }, el('span', {}, el('b', {}, t(('set.' + k) as Key)), el('small', {}, t(('setHint.' + k) as Key))), e); };
  const box = (k: 'check' | 'notify' | 'all', after = async (_on: boolean) => true) => { const e = el('input', { type: 'checkbox', role: 'switch', checked: s[k] }); e.addEventListener('change', async () => { if (e.checked && !await after(true)) { e.checked = false; return; } store.setting(k, e.checked); if (k === 'all') side.draw(); }); return el('label', { class: 'set' }, el('span', {}, el('b', {}, t(('set.' + k) as Key)), el('small', {}, t(('setHint.' + k) as Key))), e); };
  const about = el('textarea', { class: 'inp', rows: 5, maxlength: 6000, placeholder: t('aboutHint'), 'aria-label': t('set.about') }); about.value = s.about; about.addEventListener('change', () => store.setting('about', about.value));
  d.append(el('div', { class: 'sethead' }, el('h2', {}, t('settings')), button('close', t('close'), () => d.close())),
    sel('theme', [['auto', 'themeAuto'], ['light', 'themeLight'], ['dark', 'themeDark']], theme), sel('web', [['auto', 'webAuto'], ['on', 'webOn'], ['off', 'webOff']]), box('check'),
    box('notify', async () => { if (!('Notification' in window)) { toast(t('noNotify'), true); return false; } const ok = await Notification.requestPermission() === 'granted'; if (!ok) toast(t('noNotify'), true); return ok; }), box('all'),
    el('div', { class: 'set col' }, el('span', {}, el('b', {}, t('set.about')), el('small', {}, t('setHint.about'))), about),
    el('div', { class: 'set' }, el('span', {}, el('b', {}, t('set.rules')), el('small', {}, t('setHint.rules'))), el('button', { type: 'button', class: 'btn sm', onclick: () => { d.close(); void rules(); } }, t('openWord'))),
    el('div', { class: 'keys' }, ...([['Enter', 'key.send'], ['Shift Enter', 'key.line'], ['Shift Tab', 'key.plan'], ['Esc', 'key.stop'], ['Ctrl K', 'key.find'], ['Ctrl Shift O', 'key.new'], ['Ctrl P', 'quickHint'], ['Ctrl `', 'termHint'], ['/', 'key.slash'], ['@', 'key.at']] as [string, Key][]).flatMap(([k, l]) => [el('span', {}, ...k.split(' ').map((x) => el('kbd', {}, x))), el('span', {}, t(l))])));
  d.addEventListener('close', () => { if (about.value !== s.about) store.setting('about', about.value); d.remove(); }); d.addEventListener('click', (e) => { if (e.target === d) d.close(); }); document.body.append(d); d.showModal();
}

/* ---------- запуск ---------- */
function labels() {
  for (const e of document.querySelectorAll<HTMLElement>('[data-t]')) e.append(t(e.dataset.t as Key));
  for (const e of document.querySelectorAll<HTMLElement>('[data-title]')) { e.title = t(e.dataset.title as Key); e.setAttribute('aria-label', e.title); }
  for (const e of document.querySelectorAll<HTMLElement>('[data-hint]')) e.setAttribute('placeholder', t(e.dataset.hint as Key));
  for (const e of document.querySelectorAll<HTMLElement>('[data-i]')) e.prepend(icon(e.dataset.i!));
}
function keys(e: KeyboardEvent) {
  if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('dialog,.menu,.pop') && $('suggest').hidden) { if (narrow.matches && side0) setSide(false); else if (chat && run.running(chat.id) && $('talkPane').contains(document.activeElement)) { e.preventDefault(); void run.stop(chat.id); } return; }
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const act = e.shiftKey ? { KeyF: () => { go('files'); showLeft('search'); }, KeyE: () => { go('files'); showLeft('files'); }, KeyO: () => void openChat('') }[e.code]
    : { KeyS: () => { const d = docs.active(); if (d) void docs.save(d); }, KeyP: () => void search.quickOpen(), KeyK: () => { setSide(true); $('chatSearch').focus(); }, KeyB: () => setSide(!side0), Backquote: () => go('term', true) }[e.code];
  if (act) { e.preventDefault(); e.stopPropagation(); act(); }
}

async function main() {
  theme(); labels(); sizes(); if (narrow.matches) side0 = false; $('whoName').textContent = me.name;
  $('filesBar').append(button('search', t('searchHere'), () => showLeft('search')), button('plus', t('newFile'), () => void tree.create(false), 'edit'), button('newFolder', t('newFolder'), () => void tree.create(true), 'edit'), button('dots', t('more'), () => tree.moreMenu($('filesBar').lastElementChild as HTMLElement)));
  $('termBar').append(button('plus', t('termNew'), () => void term.create()));
  $('wbTabs').append(...(Object.keys(PANEL) as Tab[]).map((k) => el('button', { type: 'button', role: 'tab', id: 'wt-' + k, 'aria-controls': PANEL[k], class: 'wt', onclick: () => go(k) }, icon(ICONS[k]), el('span', {}, t(LABEL[k])))));
  addEventListener('keydown', keys, true); narrow.addEventListener('change', () => { side0 = !narrow.matches && recall('side', true); layout(); });
  const click = (id: string, fn: () => void) => $(id).addEventListener('click', fn);
  for (const k of Object.keys(GO) as Tab[]) click(GO[k], () => go(k, true));
  click('sideHide', () => setSide(false)); click('sideShow', () => setSide(true)); click('shade', () => setSide(false)); click('wbClose', () => go('')); click('wbFull', () => { full = !full; layout(); }); click('goTree', () => showLeft('files'));
  click('newChat', () => void openChat('')); click('chatTitle', () => { if (chat?.msgs.length) void side.rename(chat.id); }); click('settingsBtn', openSettings);
  click('askFile', () => { const d = docs.active(); if (!d) return; const s = docs.selected(), p = folder && inside(d.path, folder) ? d.path.slice(folder.length + 1) : d.path, was = $<HTMLTextAreaElement>('ask').value; composer.set((was ? was + '\n' : '') + '`' + p + '`' + (s && s.length < 20000 ? '\n```\n' + s + '\n```\n' : ' ')); if (narrow.matches) go(''); });

  try { await loadStatus(); } catch (e) { $('banner').hidden = false; $('banner').textContent = (e as Error).message; }
  const problem: Key | '' = !status.plan ? 'noPlan' : !status.cloud ? 'noCloud' : !status.helper ? 'noHelper' : ''; if (problem) { $('banner').hidden = false; $('banner').textContent = t(problem); }
  document.body.classList.toggle('view-only', !status.plan); $<HTMLButtonElement>('goTerm').disabled = !status.plan || !status.cloud;

  search.start(); term.start(() => {});
  preview.start((cmd) => { go('term'); void term.create(cmd); });
  edits.start((p) => void openPath('~/' + p));
  view.start({ open: (p, l) => void openPath(p, l), diff: (id) => { go('edits'); edits.focus(id); }, edits: (mid) => { go('edits'); edits.focusTurn(mid); }, preview: (port) => { preview.openPort(port); go('preview'); }, retry: (m) => void retry(m), edit: (m) => void editMsg(m),
    more: () => say({ text: t('continueText'), files: [], images: [], up: [] }), runPlan: () => { composer.setMode('agent'); say({ text: t('runPlanText'), files: [], images: [], up: [] }); }, undo: (m) => void edits.undo([m.id]), suggest: (s) => composer.set(s) });
  side.start((id) => void openChat(id));
  let known = 0; run.watchPaint((c, m) => { if (c === chat) { const n = editsOf(m).length; if (n > known) preview.touched(); known = n; } view.repaint(c, m); if (c === chat) composer.draw(); }); run.watchDone(finished); store.watchChat((id) => { if (id === chat?.id) { render(); composer.draw(); } });
  docs.on('open', (d) => { $('askFile').hidden = !d; }); docs.on('set', rewatch);

  const models = composer.start({ submit: say, command, folder: (dir) => { remember('folder', dir); if (chat) { if (dir) chat.folder = dir; else delete chat.folder; if (chat.msgs.length) store.save(chat.id); } void useFolder(dir).then(starters); composer.draw(); }, mode: (_m: Mode) => { render(); starters(); } });
  folder = recall('folder', ''); $('filesTitle').textContent = folder || t('home'); term.setDir(folder); search.setRoot(folder); preview.setRoot(folder);
  const files = status.helper ? Promise.all([docs.start(), tree.start(rewatch, (dir) => { showLeft('search'); search.setScope(dir); }, folder)]).then(() => void watch()) : docs.start();
  tab = narrow.matches ? '' : recall<Tab | ''>('tab', ''); if (tab === 'term') tab = ''; layout();
  await Promise.all([models, store.loadList().catch((e: Error) => toast(e.message, true))]);
  const want = location.hash.slice(1); await openChat(want && store.metaOf(want) ? want : '');
  for (const m of store.list.filter((x) => x.live && x.app === 'ide' && x.id !== chat?.id).slice(0, 3)) void store.load(m.id).then((c) => run.resume(c), () => {}); // ответы, которые готовились, пока окно было закрыто
  store.poll(() => chat?.id ?? '', (id) => !!run.running(id)); await files;
  document.body.classList.add('ready');
}
void main();
