import './style.css';
import { ApiError, ide, loadStatus, post, recall, remember, status } from './api';
import { t, type Key } from './i18n';
import { $, button, icon, splitter } from './ui';
import * as docs from './docs';
import * as tree from './tree';
import * as search from './search';
import * as term from './term';
import * as preview from './preview';
import * as ai from './ai';

/* ---------- панели ---------- */
type Left = 'files' | 'search';
type Right = 'preview' | 'ai';
const narrow = matchMedia('(max-width:900px)');
const layout = { left: recall<Left>('left', 'files'), right: recall<Right | ''>('right', 'ai'), term: false, screen: 'files' as 'files' | 'search' | 'code' | 'term' | Right };

function press(id: string, on: boolean) { $(id).setAttribute('aria-pressed', String(on)); }
function applyLayout() {
  const small = narrow.matches, s = layout.screen;
  const left = small ? (s === 'files' || s === 'search' ? s : '') : layout.left, right = small ? (s === 'preview' || s === 'ai' ? s : '') : layout.right, terminal = small ? s === 'term' : layout.term;
  $('left').hidden = !left; $('right').hidden = !right; $('bottom').hidden = !terminal; $('center').hidden = small && s !== 'code' && s !== 'term';
  document.body.classList.toggle('only-term', small && s === 'term');
  $('files').hidden = left !== 'files'; $('search').hidden = left !== 'search'; $('preview').hidden = right !== 'preview'; $('ai').hidden = right !== 'ai';
  press('goFiles', left === 'files'); press('goSearch', left === 'search'); press('goTerm', terminal); press('goPreview', right === 'preview'); press('goAi', right === 'ai');
  for (const b of $('mobile').children) press(b.id, b.id === 'm-' + s);
}
let previewShown = false;
function changed() {
  applyLayout();
  const on = !$('right').hidden && !$('preview').hidden;
  if (on !== previewShown) preview.visible(previewShown = on);
}
function openLeft(x: Left) { layout.left = x; layout.screen = x; remember('left', x); changed(); if (x === 'search') $('searchInput').focus(); }
function toggleRight(x: Right) { layout.right = layout.right === x && !narrow.matches ? '' : x; layout.screen = x; remember('right', layout.right); changed(); if (layout.right === 'ai') $('ask').focus(); }
function toggleTerm(on = narrow.matches || !layout.term) { layout.term = on; if (on) layout.screen = 'term'; else docs.focusEditor(); changed(); if (on) term.opened(); }

function sizes() {
  const size = { left: recall('w.left', 250), right: recall('w.right', 420), bottom: recall('w.bottom', 240) };
  const set = (k: keyof typeof size, min: number, max: () => number) => (px: number) => { size[k] = Math.round(Math.max(min, Math.min(max(), px))); document.body.style.setProperty('--' + k, size[k] + 'px'); remember('w.' + k, size[k]); };
  const l = set('left', 160, () => innerWidth * 0.4), r = set('right', 260, () => innerWidth * 0.6), b = set('bottom', 100, () => innerHeight * 0.75);
  l(size.left); r(size.right); b(size.bottom);
  splitter($('splitLeft'), false, () => size.left, l, 1); splitter($('splitRight'), false, () => size.right, r, -1); splitter($('splitBottom'), true, () => size.bottom, b, -1);
}

/* ---------- изменения на диске ---------- */
let waiting: AbortController | null = null;
const rewatch = () => waiting?.abort(); // набор открытых папок и файлов стал другим
async function watch() {
  for (;;) {
    if (document.hidden) await new Promise((ok) => document.addEventListener('visibilitychange', ok, { once: true }));
    waiting = new AbortController();
    let pause = 100;
    try {
      const r = await post<{ dirs?: Record<string, string>; files?: Record<string, string> }>(ide('changes'), { dirs: tree.revisions(), files: docs.revisions() }, waiting.signal);
      if (r.files) await docs.onDisk(r.files);
      if (r.dirs && Object.keys(r.dirs).length) await tree.onDisk(r.dirs);
    } catch (e) { if (!waiting.signal.aborted) { pause = 3000; if (!(e instanceof ApiError)) console.error(e); } }
    await new Promise((ok) => setTimeout(ok, pause));
  }
}

/* ---------- запуск ---------- */
function labels() {
  for (const e of document.querySelectorAll<HTMLElement>('[data-t]')) e.append(t(e.dataset.t as Key));
  for (const e of document.querySelectorAll<HTMLElement>('[data-title]')) { e.title = t(e.dataset.title as Key); e.setAttribute('aria-label', e.title); }
  for (const e of document.querySelectorAll<HTMLElement>('[data-hint]')) e.setAttribute('placeholder', t(e.dataset.hint as Key));
  for (const e of document.querySelectorAll<HTMLElement>('[data-i]')) e.prepend(icon(e.dataset.i!));
}
function keys(e: KeyboardEvent) {
  const mod = e.ctrlKey || e.metaKey; if (!mod || e.altKey) return;
  const run = e.shiftKey ? { KeyF: () => openLeft('search'), KeyE: () => openLeft('files') }[e.code]
    : { KeyS: () => { const d = docs.active(); if (d) void docs.save(d); }, KeyP: () => void search.quickOpen(), Backquote: () => toggleTerm() }[e.code];
  if (run) { e.preventDefault(); e.stopPropagation(); run(); }
}

async function main() {
  labels();
  sizes();
  $('filesBar').append(button('plus', t('newFile'), () => void tree.create(false), 'edit'), button('newFolder', t('newFolder'), () => void tree.create(true), 'edit'), button('upload', t('upload'), () => tree.pick(), 'edit'), button('dots', t('more'), () => tree.moreMenu($('filesBar'))));
  $('termBar').append(button('plus', t('termNew'), () => void term.create()), button('close', t('close'), () => toggleTerm(false)));
  addEventListener('keydown', keys, true);
  const click = (id: string, run: () => void) => $(id).addEventListener('click', run);
  click('goFiles', () => openLeft('files')); click('goSearch', () => openLeft('search')); click('goTerm', () => toggleTerm()); click('goPreview', () => toggleRight('preview')); click('goAi', () => toggleRight('ai'));
  for (const b of $('mobile').children) b.addEventListener('click', () => { const s = b.id.slice(2) as typeof layout.screen; if (s === 'term') return toggleTerm(true); if (s === 'preview' || s === 'ai') layout.right = s; if (s === 'files' || s === 'search') layout.left = s; layout.screen = s; changed(); });
  narrow.addEventListener('change', changed);

  try { await loadStatus(); } catch (e) { $('banner').hidden = false; $('banner').textContent = (e as Error).message; }
  const problem: Key | '' = !status.helper ? 'noHelper' : !status.plan ? 'noPlan' : !status.cloud ? 'noCloud' : '';
  if (problem) { $('banner').hidden = false; $('banner').textContent = t(problem); }
  document.body.classList.toggle('view-only', !status.plan);
  $<HTMLButtonElement>('goTerm').disabled = $<HTMLButtonElement>('m-term').disabled = !status.plan || !status.cloud;

  search.start(); ai.start(status.planId);
  term.start(() => toggleTerm(false));
  preview.start((cmd) => { if (!layout.term) { layout.term = true; changed(); } void term.create(cmd); });
  docs.on('open', (d) => { if (d && layout.screen !== 'preview' && layout.screen !== 'ai') { layout.screen = 'code'; changed(); } document.title = d ? d.path.slice(d.path.lastIndexOf('/') + 1) + ' · Premier IDE' : 'Premier IDE'; });
  docs.on('set', rewatch);
  if (status.helper) { await Promise.all([docs.start(), tree.start(rewatch, (dir) => { openLeft('search'); search.setScope(dir); })]); void watch(); } else await docs.start();
  changed();
  document.body.classList.add('ready');
}
void main();
