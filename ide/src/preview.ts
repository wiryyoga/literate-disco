// Живое превью. «Страница» собирает открытый HTML вместе с его стилями, скриптами и картинками прямо в браузере: сервер не
// нужен, изменения видны во время печати. «Порт» показывает сайт, запущенный в облачном компьютере, на отдельном адресе.
import { ApiError, dirOf, ext, get, ide, join, recall, remember, send, status } from './api';
import * as docs from './docs';
import { t } from './i18n';
import { $, toast } from './ui';

interface Port { port: number }
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml', ico: 'image/x-icon', woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf' };
let mode: 'page' | number = 'page', page = '', origin = '', shown = false, timer = 0, scrollY = 0, used = new Set<string>(), run = 0;
let openTerminal = (_cmd: string) => {};
const frame = () => $<HTMLIFrameElement>('frame');
const note = (text: string) => { $('previewNote').textContent = text; $('previewNote').hidden = !text; frame().hidden = !!text; };

/* ---------- страница без сервера ---------- */
// Страница изолирована от Premier, и браузер не даёт ей localStorage: скрипт с ним падал бы на первой строке. Вместо него — память до перезагрузки.
const STORAGE = `try{localStorage}catch{for(const n of ['localStorage','sessionStorage']){const m=new Map();Object.defineProperty(window,n,{configurable:true,value:{getItem:k=>m.get(String(k))??null,setItem:(k,v)=>{m.set(String(k),String(v))},removeItem:k=>{m.delete(String(k))},clear:()=>m.clear(),key:i=>[...m.keys()][i]??null,get length(){return m.size}}})}}`;
const cache = new Map<string, { at: number; data: Promise<ArrayBuffer> }>();
function bytes(path: string) {
  let c = cache.get(path);
  if (!c || Date.now() - c.at > 5000) cache.set(path, c = { at: Date.now(), data: send(ide('file', { path })).then((r) => r.arrayBuffer()) });
  return c.data;
}
async function text(path: string) {
  used.add(path);
  const d = docs.opened(path);
  return d?.kind === 'text' ? docs.textOf(d) : new TextDecoder().decode(await bytes(path));
}
function resolve(ref: string, from: string): string | null {
  if (!ref || /^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(ref)) return null;
  try {
    const root = ref.startsWith('/') ? dirOf(page) + '/' : from; // адрес от корня сайта: корнем считаем папку страницы
    const at = new URL(ref.replace(/^\/+/, ''), 'http://x/' + root.replace(/^\//, '').split('/').map(encodeURIComponent).join('/'));
    return decodeURIComponent(at.pathname).slice(1) || null;
  } catch { return null; }
}
async function dataUrl(path: string) {
  used.add(path);
  const type = MIME[ext(path)], data = new Uint8Array(await bytes(path));
  if (!type || data.length > 3e6) throw new Error('skip');
  let s = ''; for (let i = 0; i < data.length; i += 8192) s += String.fromCharCode(...data.subarray(i, i + 8192));
  return `data:${type};base64,${btoa(s)}`;
}
async function css(path: string): Promise<string> {
  const src = await text(path), refs = [...new Set([...src.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)].map((m) => m[1]!))];
  const found = await Promise.all(refs.map(async (ref) => { const p = resolve(ref, path); try { return p ? await dataUrl(p) : null; } catch { return null; } }));
  return src.replace(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g, (all, ref: string) => { const x = found[refs.indexOf(ref)]; return x ? `url("${x}")` : all; });
}
async function assemble(path: string): Promise<string> {
  const d = new DOMParser().parseFromString(await text(path), 'text/html'), jobs: Promise<unknown>[] = [];
  const quiet = (p: Promise<unknown>) => jobs.push(p.catch(() => {})); // нет файла — страница показывается без него, как в браузере
  for (const l of d.querySelectorAll<HTMLLinkElement>('link[rel~=stylesheet][href]')) {
    const p = resolve(l.getAttribute('href')!, path); if (!p) continue;
    quiet(css(p).then((s) => { const e = d.createElement('style'); if (l.media) e.media = l.media; e.textContent = s.replace(/<\/style/gi, '<\\/style'); l.replaceWith(e); }));
  }
  for (const s of d.querySelectorAll('script[src]')) {
    const p = resolve(s.getAttribute('src')!, path); if (!p) continue;
    quiet(text(p).then((code) => {
      s.textContent = code.replace(/<\/script/gi, '<\\/script'); s.removeAttribute('src');
      if (s.hasAttribute('defer') || s.hasAttribute('async')) d.body.append(s); // без src эти атрибуты не действуют, а страница ещё не построена
    }));
  }
  for (const i of d.querySelectorAll('img[src],source[src]')) { const p = resolve(i.getAttribute('src')!, path); if (p) quiet(dataUrl(p).then((u) => i.setAttribute('src', u))); }
  await Promise.all(jobs);
  const helper = d.createElement('script');
  helper.textContent = STORAGE + `addEventListener('load',()=>scrollTo(0,${Math.round(scrollY)}));addEventListener('scroll',()=>parent.postMessage({y:scrollY},'*'),{passive:true});`
    + `document.addEventListener('click',e=>{const a=e.target.closest&&e.target.closest('a[href]'),h=a&&a.getAttribute('href');if(h&&!/^([a-z][a-z\\d+.-]*:|\\/\\/|#)/i.test(h)){e.preventDefault();parent.postMessage({open:h},'*')}});`;
  d.head.prepend(helper);
  return (d.doctype ? '<!doctype html>' : '') + d.documentElement.outerHTML;
}
async function showPage() {
  const mine = ++run;
  if (!page) return note(t('pageHint'));
  used = new Set();
  try {
    const html = await assemble(page);
    if (mine !== run || mode !== 'page') return;
    // Без allow-same-origin: код страницы не получает ни входа в Premier, ни его API.
    frame().setAttribute('sandbox', 'allow-scripts allow-forms allow-modals allow-popups allow-pointer-lock');
    note(''); frame().removeAttribute('src'); frame().srcdoc = html;
  } catch (e) { if (mine === run) note(e instanceof ApiError ? e.message : String(e)); }
}

/* ---------- сервер в облачном компьютере ---------- */
async function enter(port: number) {
  try {
    const { url } = await get<{ url: string }>(ide('preview', { port: String(port) }));
    origin = new URL(url).origin;
    // Отдельный адрес, где нет входа в Premier; увести со страницы всю вкладку сайт тоже не может.
    frame().setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads allow-pointer-lock'); frame().removeAttribute('srcdoc');
    note(''); frame().src = url;
  } catch (e) { note(e instanceof ApiError ? (e.code === 'preview' ? t('noPreview') : e.message) : String(e)); }
}
async function ports(): Promise<number[]> {
  const r = await get<{ ports: Port[] }>('/api/cloud/ports');
  return r.ports.map((p) => p.port).filter((p) => p >= 1024).sort((a, b) => a - b);
}
function options(list: number[]) {
  const s = $<HTMLSelectElement>('previewMode'), all = [...new Set([...list, ...(typeof mode === 'number' ? [mode] : [])])];
  s.replaceChildren(new Option(t('page'), 'page'), ...all.map((p) => new Option(t('port', { p }), String(p))));
  s.value = String(mode);
}
function choose(m: 'page' | number) { mode = m; $('previewOpen').hidden = $('previewAutoBox').hidden = m === 'page'; remember('view', m); options([]); void (m === 'page' ? showPage() : enter(m)); }

const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
async function project(): Promise<{ dir: string; cmd: (port: number) => string } | null> {
  for (let dir = docs.active() ? dirOf(docs.active()!.path) : root; ; dir = dirOf(dir)) {
    const names = new Set((await get<{ items: { n: string }[] }>(ide('tree', { path: dir }))).items.map((x) => x.n));
    if (names.has('package.json')) {
      let scripts: Record<string, string> = {};
      try { scripts = (JSON.parse(await text(join(dir, 'package.json'))) as { scripts?: Record<string, string> }).scripts ?? {}; } catch { /* битый package.json: npm сам скажет об этом */ }
      const s = scripts.dev ? 'dev' : scripts.start ? 'start' : '';
      if (s) return { dir, cmd: () => `${names.has('node_modules') ? '' : 'npm install && '}npm run ${s}` };
    }
    if (names.has('index.html')) return { dir, cmd: (port) => `python3 -m http.server ${port}` };
    if (!dir) return null;
  }
}
async function launch() {
  if (!status.preview) { toast(t('noPreview'), true); return; }
  const mine = ++run;
  try {
    const p = await project(); if (!p) { toast(t('noProject'), true); return; }
    const before = await ports();
    let port = 8000; while (before.includes(port)) port++;
    openTerminal(`cd ~/${p.dir ? quote(p.dir) : ''} && ${p.cmd(port)}`);
    note(t('starting'));
    for (let i = 0; i < 60; i++) {
      await new Promise((ok) => setTimeout(ok, 1500));
      if (mine !== run) return; // за это время выбрали другое
      const fresh = (await ports()).find((x) => !before.includes(x));
      if (fresh) { choose(fresh); return; }
    }
    note(t('startFailed'));
  } catch (e) { note(e instanceof ApiError ? e.message : String(e)); }
}

const soon = (ms: number) => { clearTimeout(timer); timer = window.setTimeout(refresh, ms); };
function refresh() {
  if (!shown) return;
  if (mode === 'page') void showPage();
  else if (origin && !frame().hidden) frame().src = origin + '/'; // вход уже выполнен, cookie превью действует
  else void enter(mode);
}
let root = '';
/** Папка проекта: её index.html открывается сам, а «Запустить» ищет сервер в ней. */
export function setRoot(dir: string) { if (dir === root) return; root = dir; page = ''; used.clear(); if (typeof mode === 'number') { mode = 'page'; remember('view', mode); } if (shown) void first().then(refresh); }
async function first() {
  if (page || follow()) return;
  try { if ((await get<{ items: { n: string }[] }>(ide('tree', { path: root }))).items.some((x) => x.n === 'index.html')) { page = join(root, 'index.html'); scrollY = 0; } } catch { /* папки ещё нет */ }
}
export function visible(on: boolean) {
  shown = on;
  if (on) void first().then(() => { if (shown) choose(mode); });
}
/** Модель изменила файлы проекта. */
export function touched() { cache.clear(); if (shown && (mode === 'page' || auto())) soon(500); }
const auto = () => $<HTMLInputElement>('previewAuto').checked;
export function openPort(port: number) { mode = port; remember('view', port); if (shown) choose(port); }
function follow() { const d = docs.active(); if (d?.kind === 'text' && ['html', 'htm', 'svg'].includes(ext(d.path)) && d.path !== page) { page = d.path; scrollY = 0; return true; } return false; }

export function start(terminal: (cmd: string) => void) {
  openTerminal = terminal; mode = recall<'page' | number>('view', 'page');
  const s = $<HTMLSelectElement>('previewMode'), box = $<HTMLInputElement>('previewAuto');
  box.checked = recall('auto', true);
  box.addEventListener('change', () => remember('auto', box.checked));
  s.addEventListener('change', () => choose(s.value === 'page' ? 'page' : Number(s.value)));
  $('previewPorts').addEventListener('click', () => void ports().then((l) => { options(l); if (l.length && mode === 'page') choose(l[0]!); else if (!l.length) toast(t('quickNone')); }).catch((e: Error) => toast(e.message, true)));
  $('previewRun').addEventListener('click', () => void launch());
  $('previewReload').addEventListener('click', () => { cache.clear(); refresh(); });
  $('previewOpen').addEventListener('click', () => {
    window.open('/api/cloud/open?port=' + mode, '_blank', 'noopener');
  });
  docs.on('open', () => { if (shown && follow() && mode === 'page') void showPage(); });
  docs.on('edit', (d) => { if (shown && mode === 'page' && used.has(d.path)) soon(450); });
  docs.on('saved', () => { if (shown && mode !== 'page' && auto()) soon(250); });
  addEventListener('message', (e: MessageEvent<{ y?: unknown; open?: unknown }>) => {
    if (e.source !== frame().contentWindow || mode !== 'page' || !e.data) return;
    if (typeof e.data.y === 'number') scrollY = e.data.y;
    if (typeof e.data.open === 'string') { const p = resolve(e.data.open.replace(/[?#].*$/, ''), page); if (p && /^html?$/.test(ext(p))) { page = p; scrollY = 0; void showPage(); } }
  });
}
