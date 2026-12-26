// Поиск по всем файлам и быстрый переход к файлу.
import { ApiError, base, dirOf, ide, lines, send } from './api';
import * as docs from './docs';
import { t } from './i18n';
import { $, el, icon } from './ui';

type Hit = [line: number, from: number, len: number, text: string, at: number];
let ctl: AbortController | null = null, timer = 0, scope = '', root = '';
/** Поиск идёт по папке проекта. */
export const setRoot = (dir: string) => { root = dir; setScope(dir); };

function fileBlock(path: string, hits: Hit[]) {
  const list = hits.map(([line, from, len, text, at]) => el('button', { type: 'button', class: 'hit', onclick: () => void docs.open(path, { line, from, len }) },
    el('i', {}, String(line)), el('span', {}, text.slice(0, at), el('mark', {}, text.slice(at, at + len)), text.slice(at + len))));
  return el('details', { class: 'found', open: true }, el('summary', { title: path }, icon('chevron'), el('b', {}, base(path)), el('small', {}, dirOf(path)), el('em', {}, String(hits.length))), ...list);
}
async function run() {
  ctl?.abort();
  const box = $('results'), note = $('searchNote'), q = $<HTMLInputElement>('searchInput').value;
  box.replaceChildren(); note.textContent = '';
  if (!q.trim()) return;
  const mine = ctl = new AbortController();
  const flag = (id: string) => $(id).getAttribute('aria-pressed') === 'true';
  const params = { q, base: scope, ...(flag('optCase') ? { case: '1' } : {}), ...(flag('optWord') ? { word: '1' } : {}), ...(flag('optRe') ? { re: '1' } : {}) };
  note.textContent = t('loading');
  try {
    let r: Response | null = null;
    for (let i = 0; !r; i++) {
      try { r = await send(ide('search', params), { signal: mine.signal }); } catch (e) {
        if (!(e instanceof ApiError) || e.code !== 'busy' || i > 8) throw e; // прошлый поиск ещё останавливается
        await new Promise((ok) => setTimeout(ok, 200));
      }
    }
    await lines(r, (x) => {
      if (mine !== ctl) return;
      if (x.p) box.append(fileBlock(x.p, x.m));
      else if (x.done) note.textContent = !x.hits ? t('nothing') : x.cut ? t('foundCut', { n: x.hits }) : t('found', { n: x.hits, f: x.files });
    });
  } catch (e) { if (mine === ctl && !mine.signal.aborted) note.textContent = e instanceof ApiError ? e.message : t('e.network'); }
}
export function setScope(dir: string) {
  scope = dir;
  const s = $('searchScope'); s.hidden = !dir;
  s.replaceChildren(el('span', {}, t('scope', { p: dir })), el('button', { type: 'button', class: 'link', onclick: () => setScope(root) }, t('scopeOff')));
  void run();
}

/* ---------- быстрый переход ---------- */
// Буквы запроса должны идти в пути по порядку; выше те, что стоят подряд, в начале слова и в имени файла.
function score(path: string, q: string): number {
  const p = path.toLowerCase(), name = p.lastIndexOf('/') + 1;
  const whole = p.indexOf(q, name); if (whole >= 0) return 1000 - (whole - name) * 2 - (p.length - name) * 0.5;
  let s = 0, at = -1;
  for (const c of q) {
    const i = p.indexOf(c, at + 1); if (i < 0) return -Infinity;
    s += i === at + 1 ? 6 : i === 0 || '/._- '.includes(p[i - 1]!) ? 5 : 1; if (i >= name) s += 2;
    at = i;
  }
  return s - p.length * 0.05;
}
export async function quickOpen() {
  if (document.querySelector('.quick')) return;
  const input = el('input', { class: 'inp', placeholder: t('quick'), 'aria-label': t('quick'), spellcheck: 'false', autocomplete: 'off', autofocus: true }), list = el('div', { class: 'qlist', role: 'listbox' });
  const d = el('dialog', { class: 'dlg quick' }, input, list);
  let paths: string[] | null = null, cur = 0;
  const pick = (p?: string) => { d.close(); if (p) void docs.open(p); };
  const draw = () => {
    if (!paths) { list.textContent = t('loading'); return; }
    const q = input.value.trim().toLowerCase().replace(/\s+/g, '');
    const top = !q ? paths.slice(0, 50) : paths.map((p) => [score(p, q), p] as const).filter((x) => x[0] > -Infinity).sort((a, b) => b[0] - a[0]).slice(0, 50).map((x) => x[1]);
    cur = Math.max(0, Math.min(cur, top.length - 1));
    list.replaceChildren(...top.map((p, i) => el('button', { type: 'button', role: 'option', 'aria-selected': String(i === cur), tabindex: -1, 'data-p': p, onclick: () => pick(p) }, el('b', {}, base(p)), el('small', {}, dirOf(p)))));
    if (!top.length) list.textContent = t('quickNone');
    list.children[cur]?.scrollIntoView({ block: 'nearest' });
  };
  input.addEventListener('input', () => { cur = 0; draw(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); cur += e.key === 'ArrowDown' ? 1 : -1; draw(); }
    if (e.key === 'Enter') { e.preventDefault(); pick((list.children[cur] as HTMLElement | undefined)?.dataset.p); }
  });
  d.addEventListener('close', () => d.remove());
  d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
  document.body.append(d); d.showModal(); draw();
  try { paths = (await (await send(ide('paths', { base: root }))).text()).split('\n').filter(Boolean); draw(); } catch (e) { list.textContent = (e as Error).message; }
}

export function start() {
  const input = $<HTMLInputElement>('searchInput'), later = () => { clearTimeout(timer); timer = window.setTimeout(() => void run(), 250); };
  input.addEventListener('input', later);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(timer); void run(); } });
  for (const id of ['optCase', 'optWord', 'optRe']) $(id).addEventListener('click', () => { const b = $(id); b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')); void run(); });
}
