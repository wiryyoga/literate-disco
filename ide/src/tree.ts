// Дерево файлов. Папки читаются по мере раскрытия, а на странице есть только видимые строки, поэтому размер проекта не важен.
import { ApiError, dirOf, get, ide, inside, join, post, recall, remember, send, status } from './api';
import * as docs from './docs';
import { t } from './i18n';
import { $, askName, confirm, el, icon, menu, toast, type MenuItem } from './ui';

interface Item { n: string; d?: boolean; l?: boolean }
interface Folder { rev: string; items: Item[]; cut: boolean }
interface Row { path: string; name: string; dir: boolean; link: boolean; depth: number }

const ROW = 26;
const folders = new Map<string, Folder>();
const expanded = new Set<string>(recall<string[]>('expanded', []));
let root = '', rows: Row[] = [], cursor = '', hidden = recall('hidden', false);
let onChange = () => {}, onSearch = (_dir: string) => {};
export const revisions = () => Object.fromEntries([...folders].map(([p, f]) => [p, f.rev]));

async function load(dir: string) {
  try { folders.set(dir, await get<Folder>(ide('tree', { path: dir }))); } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    folders.delete(dir);
    if (e.temporary) { toast(e.message, true); return; }
    if (dir !== root) { expanded.delete(dir); if (e.code !== 'missing') toast(e.message, true); } else folders.set(root, { rev: '', items: [], cut: false });
  }
}
const keep = () => { remember('expanded', [...expanded].slice(-300)); onChange(); };

function layout() {
  rows = [];
  const add = (dir: string, depth: number) => {
    for (const it of folders.get(dir)?.items ?? []) {
      if (!hidden && !dir && it.n.startsWith('.')) continue; // служебные папки в корне: .cache, .npm, .premier
      const path = join(dir, it.n);
      rows.push({ path, name: it.n, dir: !!it.d, link: !!it.l, depth });
      if (it.d && expanded.has(path)) add(path, depth + 1);
    }
  };
  add(root, 0);
  $('tree').querySelector<HTMLElement>('.space')!.style.height = rows.length * ROW + 'px';
  $('treeEmpty').hidden = rows.length > 0 || !folders.has(root);
  paint();
}
function paint() {
  const box = $('tree'), from = Math.max(0, Math.floor(box.scrollTop / ROW) - 8), to = Math.min(rows.length, from + Math.ceil(box.clientHeight / ROW) + 16);
  const open = docs.active()?.path;
  const list = box.querySelector<HTMLElement>('.rows')!;
  list.style.transform = `translateY(${from * ROW}px)`;
  list.replaceChildren(...rows.slice(from, to).map((r) => {
    const e = el('div', { id: r.path === cursor ? 'treeCursor' : null, class: 'row' + (r.path === open ? ' open' : '') + (r.path === cursor ? ' cur' : ''), role: 'treeitem', 'aria-level': r.depth + 1,
      'aria-selected': String(r.path === cursor), 'aria-expanded': r.dir ? String(expanded.has(r.path)) : null, 'data-p': r.path, title: r.path },
      r.dir ? icon('chevron') : null, icon(r.dir ? 'folder' : 'file'), el('span', {}, r.name), r.link && el('small', {}, '↗'));
    e.style.paddingLeft = 8 + r.depth * 14 + (r.dir ? 0 : 16) + 'px';
    return e;
  }));
  box.setAttribute('aria-activedescendant', cursor ? 'treeCursor' : '');
}
const rowOf = (path: string) => rows.find((r) => r.path === path);
function select(path: string) {
  cursor = path;
  const i = rows.findIndex((r) => r.path === path), box = $('tree');
  if (i >= 0) { const y = i * ROW; if (y < box.scrollTop) box.scrollTop = y; else if (y + ROW > box.scrollTop + box.clientHeight) box.scrollTop = y + ROW - box.clientHeight; }
  paint();
}
async function toggle(path: string, open = !expanded.has(path)) {
  if (open) { expanded.add(path); if (!folders.has(path)) await load(path); } else {
    expanded.delete(path);
    for (const p of [...folders.keys()]) if (p !== root && inside(p, path)) folders.delete(p); // закрытые папки не отслеживаются
  }
  layout(); keep();
}
/** Раскрывает папки до файла и показывает его. */
export async function revealPath(path: string) {
  if (root && !inside(path, root)) return; // файл не из этого проекта
  const parts = dirOf(path).slice(root.length).split('/').filter(Boolean);
  let dir = root;
  for (const p of parts) { dir = join(dir, p); expanded.add(dir); if (!folders.has(dir)) await load(dir); }
  layout(); select(path); keep();
}
/** Сервер сообщил, что содержимое папок изменилось. */
export async function onDisk(changes: Record<string, string>) {
  const dirs = Object.keys(changes).filter((d) => folders.has(d));
  await Promise.all(dirs.map(load));
  await restore();
}
async function restore() { // папки, которые должны быть раскрыты, но ещё не прочитаны
  for (let i = 0; i < 20; i++) {
    const need = [...folders].flatMap(([dir, f]) => f.items.filter((x) => x.d).map((x) => join(dir, x.n))).filter((p) => expanded.has(p) && !folders.has(p));
    if (!need.length) break;
    await Promise.all(need.map(load));
  }
  layout();
}
export const refresh = async (dir: string) => { if (folders.has(dir)) await load(dir); layout(); onChange(); };

/* ---------- действия ---------- */
const target = (r?: Row) => (!r ? root : r.dir ? r.path : dirOf(r.path));
const where = (dir: string) => (dir ? t('inFolder', { p: dir }) : t('home'));
async function attempt(run: () => Promise<void>) { try { await run(); } catch (e) { if (e instanceof ApiError) toast(e.message, true); else throw e; } }

export async function create(folder: boolean, dir = target(rowOf(cursor))) {
  const name = await askName(t(folder ? 'newFolder' : 'newFile'), where(dir), t('create')); if (!name) return;
  const path = join(dir, name);
  await attempt(async () => {
    if (folder) await post(ide('mkdir'), { path }); else await send(ide('file', { path, rev: '' }), { method: 'PUT', body: '' });
    if (folders.has(dir)) await load(dir);
    await revealPath(path);
    if (!folder) await docs.open(path);
  });
}
async function rename(r: Row) {
  const name = await askName(t('rename'), where(dirOf(r.path)), t('rename'), r.name); if (!name || name === r.name) return;
  const to = join(dirOf(r.path), name);
  await attempt(async () => {
    if (!(await docs.flush(r.path))) { toast(t('unsaved'), true); return; }
    await post(ide('move'), { from: r.path, to });
    for (const p of [...expanded]) if (inside(p, r.path)) { expanded.delete(p); expanded.add(to + p.slice(r.path.length)); }
    for (const p of [...folders.keys()]) if (p && inside(p, r.path)) folders.delete(p);
    await docs.moved(r.path, to);
    await load(dirOf(r.path)); await restore(); select(to); keep();
  });
}
async function remove(r: Row) {
  if (!(await confirm(t('removeAsk', { p: r.path }), t('remove'), true))) return;
  await attempt(async () => {
    await post('/api/cloud/delete', { path: '~/' + r.path });
    await docs.moved(r.path, null);
    for (const p of [...expanded, ...folders.keys()]) if (p && inside(p, r.path)) { expanded.delete(p); folders.delete(p); }
    cursor = ''; await refresh(dirOf(r.path)); keep();
  });
}
export async function upload(files: Iterable<File>, dir = target(rowOf(cursor))) {
  const list = [...files]; let n = 0;
  await attempt(async () => {
    for (const f of list) {
      toast(t('uploading', { n: f.name }));
      await send(`/api/cloud/upload?${new URLSearchParams({ dir: dir ? '~/' + dir : '~', name: f.name, uniq: '1' })}`, { method: 'POST', body: f }); n++;
    }
  });
  if (n) toast(t('uploaded', { n }));
  if (dir) await toggle(dir, true);
  await refresh(dir);
}
function download(r: Row) { el('a', { href: `/api/cloud/${r.dir ? 'zip' : 'file'}?path=${encodeURIComponent('~/' + r.path)}`, download: r.name }).click(); }
function actions(x: number, y: number, r?: Row) {
  const items: MenuItem[] = [];
  if (status.plan) items.push({ label: t('newFile'), run: () => void create(false, target(r)) }, { label: t('newFolder'), run: () => void create(true, target(r)) }, { label: t('upload'), run: () => pick(target(r)) });
  if (r) {
    items.push({ label: t(r.dir ? 'downloadZip' : 'download'), run: () => download(r) }, { label: t('copyPath'), run: () => void navigator.clipboard.writeText('~/' + r.path).then(() => toast(t('copied'))) });
    if (r.dir) items.push({ label: t('searchHere'), run: () => onSearch(r.path) });
    if (status.plan) items.push({ label: t('rename'), run: () => void rename(r) });
    items.push({ label: t('remove'), danger: true, run: () => void remove(r) });
  } else items.push({ label: t('hidden'), checked: hidden, run: () => { hidden = !hidden; remember('hidden', hidden); layout(); } });
  menu(x, y, items);
}
export const moreMenu = (at: HTMLElement) => { const b = at.getBoundingClientRect(); actions(b.left, b.bottom + 4); };
let uploadDir = '';
export function pick(dir = target(rowOf(cursor))) { uploadDir = dir; $<HTMLInputElement>('uploadInput').click(); }

/** Показывает только папку проекта. */
export async function setRoot(dir: string) { root = dir; cursor = ''; folders.clear(); $('tree').scrollTop = 0; await load(root); await restore(); onChange(); }

export async function start(changed: () => void, searchIn: (dir: string) => void, dir: string) {
  root = dir;
  onChange = changed; onSearch = searchIn;
  const box = $('tree');
  box.append(el('div', { class: 'space' }), el('div', { class: 'rows' }));
  let frame = 0;
  box.addEventListener('scroll', () => { frame ||= requestAnimationFrame(() => { frame = 0; paint(); }); }, { passive: true });
  new ResizeObserver(() => paint()).observe(box);
  const at = (e: Event) => rowOf((e.target as HTMLElement).closest<HTMLElement>('[data-p]')?.dataset.p ?? '');
  box.addEventListener('click', (e) => { const r = at(e); if (!r) return; select(r.path); if (r.dir) void toggle(r.path); else void docs.open(r.path); });
  box.addEventListener('contextmenu', (e) => { e.preventDefault(); const r = at(e); if (r) select(r.path); actions(e.clientX, e.clientY, r); });
  box.addEventListener('keydown', (e) => {
    const i = rows.findIndex((r) => r.path === cursor), r = rows[i];
    const go = (n: number) => { const x = rows[Math.max(0, Math.min(rows.length - 1, n))]; if (x) select(x.path); };
    const keys: Record<string, () => void> = {
      ArrowDown: () => go(i + 1), ArrowUp: () => go(i < 0 ? 0 : i - 1), Home: () => go(0), End: () => go(rows.length - 1),
      ArrowRight: () => { if (r?.dir) { if (!expanded.has(r.path)) void toggle(r.path, true); else go(i + 1); } },
      ArrowLeft: () => { if (r?.dir && expanded.has(r.path)) void toggle(r.path, false); else if (r && dirOf(r.path)) select(dirOf(r.path)); },
      Enter: () => { if (r) { if (r.dir) void toggle(r.path); else void docs.open(r.path); } },
      F2: () => { if (r && status.plan) void rename(r); }, Delete: () => { if (r) void remove(r); },
      ContextMenu: () => { const b = document.getElementById('treeCursor')?.getBoundingClientRect(); if (r && b) actions(b.left + 40, b.bottom, r); },
    };
    const run = e.ctrlKey || e.metaKey || e.altKey ? undefined : keys[e.key];
    if (run) { e.preventDefault(); run(); }
  });
  box.addEventListener('dragover', (e) => { if (status.plan && e.dataTransfer?.types.includes('Files')) { e.preventDefault(); box.classList.add('drop'); } });
  box.addEventListener('dragleave', () => box.classList.remove('drop'));
  box.addEventListener('drop', (e) => { box.classList.remove('drop'); if (status.plan && e.dataTransfer?.files.length) { e.preventDefault(); void upload(e.dataTransfer.files, target(at(e))); } });
  const input = $<HTMLInputElement>('uploadInput');
  input.addEventListener('change', () => { const files = [...input.files ?? []]; input.value = ''; void upload(files, uploadDir); });
  docs.on('open', (d) => { if (d) { cursor = d.path; if (rowOf(d.path)) select(d.path); else paint(); } else paint(); });
  await load(root); await restore();
}
