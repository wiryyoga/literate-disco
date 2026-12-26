// Список разговоров: закреплённые, по датам, поиск по названию и тексту.
import { t } from '../i18n';
import { $, askName, confirm, el, icon, menu, toast } from '../ui';
import * as run from './run';
import * as store from './store';
import type { Meta } from './types';

let current = '', open = (_id: string) => {}, found: Set<string> | null = null, timer = 0, ctl: AbortController | null = null;
const box = () => $('chats');
export const select = (id: string) => { current = id; draw(); };

function actions(m: Meta, x: number, y: number) {
  menu(x, y, [
    { label: t(m.pin ? 'unpin' : 'pin'), run: () => void store.edit(m.id, { pin: !m.pin }).catch(fail) },
    { label: t('rename'), run: () => void rename(m.id) },
    { label: t('remove'), danger: true, run: () => void remove(m) },
  ]);
}
const fail = (e: Error) => toast(e.message, true);
export async function rename(id: string) { const m = store.metaOf(id), v = await askName(t('renameChat'), '', t('rename'), m?.title ?? '', true); if (v) await store.edit(id, { title: v }).catch(fail); }
async function remove(m: Meta) {
  if (run.running(m.id)) { toast(t('stopFirst'), true); return; }
  if (!await confirm(t('removeChat', { p: m.title || t('untitled') }), t('remove'), true)) return;
  try { await store.remove(m.id); if (m.id === current) open(''); } catch (e) { fail(e as Error); }
}
const day = (at: number) => { const d = new Date(); d.setHours(0, 0, 0, 0); const n = (d.getTime() - at) / 864e5; return n <= 0 ? 'today' : n <= 1 ? 'yesterday' : n <= 7 ? 'week' : 'older'; };
function row(m: Meta) {
  const live = !!run.running(m.id), more = el('button', { type: 'button', class: 'ib sm', title: t('more'), 'aria-label': t('more') }, icon('dots'));
  const link = el('button', { type: 'button', class: 'open', 'aria-current': m.id === current ? 'true' : null, onclick: () => open(m.id) }, live ? el('span', { class: 'pulse', title: t('working') }) : null, el('span', { class: 'grow' }, el('span', { class: 'title' }, m.title || t('untitled')), m.folder ? el('small', {}, m.folder) : null));
  const r = el('div', { class: 'chatrow' + (m.id === current ? ' on' : '') }, link, more);
  more.addEventListener('click', () => { const b = more.getBoundingClientRect(); actions(m, b.left, b.bottom + 2); }); r.addEventListener('contextmenu', (e) => { e.preventDefault(); actions(m, e.clientX, e.clientY); });
  return r;
}
let limit = 80;
export function draw() {
  const q = $<HTMLInputElement>('chatSearch').value.trim().toLowerCase();
  const list = store.list.filter((m) => (store.settings.all || m.app === 'ide' || m.id === current) && (!q || m.title.toLowerCase().includes(q) || found?.has(m.id))), out: HTMLElement[] = []; let head = '';
  const pinned = list.filter((m) => m.pin), rest = list.filter((m) => !m.pin);
  if (pinned.length) out.push(el('h3', {}, t('pinned')), ...pinned.map(row));
  for (const m of rest.slice(0, limit)) { const d = day(m.at); if (d !== head) { head = d; out.push(el('h3', {}, t(d))); } out.push(row(m)); }
  if (rest.length > limit) out.push(el('button', { type: 'button', class: 'link pad', onclick: () => { limit += 200; draw(); } }, t('showMore')));
  if (!out.length) out.push(el('p', { class: 'dim pad' }, q ? t('quickNone') : t('noChats')));
  const top = box().scrollTop; box().replaceChildren(...out); box().scrollTop = top;
}
export function start(go: (id: string) => void) {
  open = go; store.watchList(draw); run.watchDone(draw);
  $('chatSearch').addEventListener('input', () => {
    const q = $<HTMLInputElement>('chatSearch').value.trim(); found = null; draw(); clearTimeout(timer); ctl?.abort(); if (q.length < 2) return;
    timer = window.setTimeout(() => { ctl = new AbortController(); store.find(q, ctl.signal).then((s) => { found = s; draw(); }, () => {}); }, 250);
  });
}
