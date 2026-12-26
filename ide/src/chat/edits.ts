// Правки: что модель изменила в файлах, по ответам, с отменой.
import { ApiError, get, ide, inside, post } from '../api';
import { languageOf } from '../langs';
import { t } from '../i18n';
import { $, confirm, el, icon, toast } from '../ui';
import * as run from './run';
import * as store from './store';
import type { Chat } from './types';

interface Row { id: number; mid: string; kind: string; path: string; dest: string | null; add: number; del: number; at: number; undone: boolean; text: boolean }
let rows: Row[] = [], chat: Chat | null = null, openFile = (_p: string) => {}, shown = false, stale = true, want = 0;
const expanded = new Set<number>();
const local = (p: string) => (chat?.folder && inside(p, chat.folder) ? p.slice(chat.folder.length + 1) : p);
const KIND: Record<string, 'created' | 'deleted' | 'moved' | ''> = { create: 'created', delete: 'deleted', move: 'moved' };

export const count = () => new Set(rows.filter((r) => !r.undone).map((r) => r.path)).size;
export async function load() {
  const c = chat; if (!c?.msgs.length) { rows = []; draw(); return; }
  try { const r = await get<{ edits: Row[] }>(ide('edits', { cid: c.id })); if (c !== chat) return; rows = r.edits; stale = false; } catch (e) { if (shown) toast((e as Error).message, true); }
  draw();
}
export function show(c: Chat | null) { chat = c; rows = []; expanded.clear(); stale = true; void load(); }
export function visible(on: boolean) { shown = on; if (on && stale) void load(); else if (on) draw(); }
export function refresh() { stale = true; void load(); }

async function diff(box: HTMLElement, r: Row) {
  box.textContent = t('loading');
  try {
    const [x, { EditorState }, { EditorView, lineNumbers }, { unifiedMergeView }, { syntaxHighlighting }, { classHighlighter }, lang] = await Promise.all([get<{ old: string | null; new: string | null }>(ide('edit', { id: String(r.id) })), import('@codemirror/state'), import('@codemirror/view'), import('@codemirror/merge'), import('@codemirror/language'), import('@lezer/highlight'), languageOf(r.path)?.load()]);
    if (!box.isConnected) return; box.replaceChildren();
    new EditorView({ parent: box, state: EditorState.create({ doc: x.new ?? '', extensions: [lineNumbers(), EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.lineWrapping, syntaxHighlighting(classHighlighter), lang ?? [], unifiedMergeView({ original: x.old ?? '', mergeControls: false, gutter: true, collapseUnchanged: { margin: 3, minSize: 6 } })] }) });
  } catch (e) { box.textContent = (e as Error).message; }
}
function fileRow(r: Row) {
  const body = el('div', { class: 'diffbox' }), k = KIND[r.kind];
  const d = el('details', { class: 'fdiff' + (r.undone ? ' undone' : ''), id: 'edit' + r.id, open: expanded.has(r.id) }, el('summary', {}, icon('chevron'), el('span', { class: 'what mono' }, local(r.path) + (r.dest ? ' → ' + local(r.dest) : '')), k && el('span', { class: 'badge' }, t(k)), r.undone ? el('span', { class: 'badge' }, t('undone')) : null, el('span', { class: 'gap' }), r.add || r.del ? el('span', { class: 'pm' }, el('b', {}, '+' + r.add), el('i', {}, '−' + r.del)) : null,
    r.kind !== 'delete' ? el('button', { type: 'button', class: 'ib sm', title: t('openFile'), 'aria-label': t('openFile'), onclick: (e: Event) => { e.preventDefault(); openFile(r.dest ?? r.path); } }, icon('external')) : null), body);
  const fill = () => { if (d.open) { expanded.add(r.id); if (!body.childNodes.length) { if (r.text) void diff(body, r); else body.append(el('p', { class: 'dim pad' }, t(r.kind === 'move' ? 'movedOnly' : 'noText'))); } } else expanded.delete(r.id); };
  d.addEventListener('toggle', fill); fill();
  return d;
}
function draw() {
  $('editsCount').textContent = String(count() || ''); $('editsCount').hidden = !count(); if (!shown) return;
  const list = $('edits'), turns: { mid: string; rows: Row[] }[] = [];
  for (const r of rows) { const g = turns.at(-1); if (g?.mid === r.mid) g.rows.push(r); else turns.push({ mid: r.mid, rows: [r] }); }
  $('editsEmpty').hidden = rows.length > 0;
  list.replaceChildren(...turns.reverse().map((g) => {
    const i = chat!.msgs.findIndex((m) => m.id === g.mid), ask = chat!.msgs.slice(0, Math.max(0, i)).reverse().find((m) => m.r === 'u')?.t ?? '', live = g.rows.some((r) => !r.undone);
    return el('section', { class: 'turn' }, el('header', {}, el('div', {}, el('b', {}, ask.split('\n')[0]!.slice(0, 120) || t('answer')), el('small', {}, new Date(g.rows[0]!.at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))), live && el('button', { type: 'button', class: 'btn sm edit', onclick: () => void undo([g.mid]) }, icon('undo'), t('undo'))), ...g.rows.map(fileRow));
  }));
  if (want) { const d = document.getElementById('edit' + want) as HTMLDetailsElement | null; want = 0; if (d) { d.open = true; d.scrollIntoView({ block: 'start' }); } }
}
export function focus(id: number) { want = id; if (rows.some((r) => r.id === id)) draw(); else void load(); }
export function focusTurn(mid: string) { void load().then(() => { const r = rows.find((x) => x.mid === mid); if (r) focus(r.id); }); }

/** Возвращает файлы к виду до ответа. Более поздние правки тех же файлов отменяются вместе с ним. */
export async function undo(mids: string[], ask = true): Promise<boolean> {
  const c = chat; if (!c) return false; if (run.running(c.id)) { toast(t('undoBusy'), true); return false; }
  await load(); const files = [...new Set(rows.filter((r) => mids.includes(r.mid) && !r.undone).map((r) => local(r.path)))]; if (!files.length) return true;
  if (ask && !await confirm(t('undoAsk', { p: files.slice(0, 8).join(', ') + (files.length > 8 ? '…' : '') }), t('undo'), true)) return false;
  try {
    const kept = new Set<string>(); let done = 0;
    for (const mid of [...c.msgs].reverse().map((m) => m.id).filter((id) => mids.includes(id))) { const r = await post<{ done: string[]; kept: string[] }>(ide('undo'), { cid: c.id, mid }); done += r.done.length; for (const p of r.kept) kept.add(local(p)); }
    toast(kept.size ? t('undoKept', { p: [...kept].join(', ') }) : t('undoDone', { n: done }), kept.size > 0);
  } catch (e) { toast(e instanceof ApiError ? e.message : String(e), true); return false; } finally {
    await load(); const gone = new Set(rows.filter((r) => r.undone).map((r) => r.id));
    for (const m of c.msgs) for (const p of m.parts ?? []) if (p.k === 'tool' && p.edit && gone.has(p.edit.id)) p.edit.undone = true;
    store.save(c.id); store.changed(c.id);
  }
  return true;
}
export const hasEdits = (mids: string[]) => rows.some((r) => mids.includes(r.mid) && !r.undone);
export function start(open: (p: string) => void) { openFile = open; run.watchDone((c) => { if (c === chat) refresh(); }); }
