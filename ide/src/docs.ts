// Открытые файлы: вкладки, редактор и автосохранение.
import { Annotation, Compartment, EditorState, Text, type Extension, type TransactionSpec } from '@codemirror/state';
import { EditorView, crosshairCursor, drawSelection, dropCursor, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers, rectangularSelection } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { HighlightStyle, bracketMatching, foldGutter, foldKeymap, indentOnInput, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { tags as g } from '@lezer/highlight';
import { ApiError, base, ext, ide, inside, recall, remember, send, status } from './api';
import { editorPhrases, t } from './i18n';
import { languageOf } from './langs';
import { $, button, confirm, el, icon, toast } from './ui';

const TINY = 20000, SAVE_AFTER = 700, SAVE_AT_LEAST = 3000, RETRY = 3000, HIGHLIGHT_MAX = 1 << 20;
const IMAGES = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico']);

export interface Doc {
  path: string;
  kind: 'text' | 'image' | 'none';
  note: string; // почему файл не открыт в редакторе
  state: EditorState | null;
  scroll: ReturnType<EditorView['scrollSnapshot']> | null;
  eol: string;
  rev: string; // версия файла на диске, на которой основан текст
  seen: string; // последняя версия, о которой сообщил сервер
  disk: string; // текст этой версии
  tried: string | null; // текст, на сохранение которого не пришёл ответ
  edits: number; // правок сделано и сохранено
  kept: number;
  since: number; // когда появилась первая несохранённая правка
  timer: number;
  job: Promise<boolean> | null;
  trouble: '' | 'offline' | 'conflict' | 'gone' | 'failed';
}
const docs: Doc[] = [];
let current: Doc | null = null;
let view: EditorView;
const External = Annotation.define<boolean>();
const language = new Compartment(), locked = new Compartment();

/* ---------- события для других панелей ---------- */
type Events = { open: Doc | null; edit: Doc; saved: Doc; set: void };
const listeners: { [K in keyof Events]: ((x: Events[K]) => void)[] } = { open: [], edit: [], saved: [], set: [] };
export const on = <K extends keyof Events>(name: K, fn: (x: Events[K]) => void) => { listeners[name].push(fn); };
const emit = <K extends keyof Events>(name: K, x: Events[K]) => { for (const fn of listeners[name]) fn(x); };

export const active = () => current;
export const isDirty = (d: Doc) => d.edits !== d.kept;
export const opened = (path: string) => docs.find((d) => d.path === path);
export const revisions = () => Object.fromEntries(docs.map((d) => [d.path, d.seen]));

/* ---------- текст ---------- */
const stateOf = (d: Doc) => (d === current ? view.state : d.state!);
export const textOf = (d: Doc) => { const s = stateOf(d); return s.doc.sliceString(0, s.doc.length, d.eol); };
export const selected = () => (current?.kind === 'text' ? view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to) : '');
const split = (s: string) => Text.of(s.split(/\r\n?|\n/));

function apply(d: Doc, spec: TransactionSpec) {
  if (d === current) view.dispatch(spec); else d.state = d.state!.update(spec).state;
}
// Окончания строк сохраняются такими, какими были: CRLF остаётся CRLF, а в файле со смешанными \r остаётся знаком в строке.
function eolOf(text: string) {
  if (!text.includes('\r')) return '';
  return /\r(?!\n)|(^|[^\r])\n/.test(text) ? 'mixed' : '\r\n';
}
function indentOf(text: string) {
  const m = /^(\t| {2,8})\S/m.exec(text.slice(0, 20000));
  return !m ? '  ' : m[1] === '\t' ? '\t' : m[1]!.length >= 4 && !/^ {2}\S/m.test(text.slice(0, 20000)) ? '    ' : '  ';
}

const colors = HighlightStyle.define([
  { tag: [g.comment, g.meta], color: 'var(--core-syn-comment)' }, { tag: [g.string, g.regexp, g.special(g.string)], color: 'var(--core-syn-string)' },
  { tag: [g.number, g.bool, g.null, g.atom], color: 'var(--core-syn-number)' }, { tag: [g.keyword, g.operatorKeyword, g.modifier], color: 'var(--core-syn-keyword)' },
  { tag: [g.tagName, g.angleBracket], color: 'var(--core-syn-tag)' }, { tag: [g.typeName, g.className, g.namespace], color: 'var(--core-syn-type)' },
  { tag: [g.attributeName, g.propertyName], color: 'var(--core-syn-attr)' }, { tag: [g.function(g.variableName), g.function(g.propertyName)], color: 'var(--core-syn-function, var(--core-syn-type))' },
  { tag: [g.punctuation, g.operator, g.separator], color: 'var(--core-syn-punct)' }, { tag: g.heading, color: 'var(--core-syn-keyword)', fontWeight: '600' },
  { tag: g.link, textDecoration: 'underline' }, { tag: g.strong, fontWeight: '600' }, { tag: g.emphasis, fontStyle: 'italic' }, { tag: g.invalid, color: 'var(--core-bad)' },
]);
const common: Extension = [
  lineNumbers(), foldGutter(), highlightActiveLineGutter(), highlightSpecialChars(), history(), drawSelection(), dropCursor(), EditorState.allowMultipleSelections.of(true), indentOnInput(),
  syntaxHighlighting(colors), bracketMatching(), closeBrackets(), autocompletion(), rectangularSelection(), crosshairCursor(), highlightActiveLine(), highlightSelectionMatches(), search({ top: true }),
  keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...completionKeymap, indentWithTab]),
  EditorState.phrases.of(editorPhrases), EditorView.contentAttributes.of({ 'aria-label': t('codeWord'), spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off' }),
  EditorView.updateListener.of((u) => {
    if (!current) return;
    if (u.docChanged && !u.transactions.some((tr) => tr.annotation(External))) changed(current);
    if (u.docChanged || u.selectionSet) showStatus();
  }),
];
function makeState(path: string, text: string, eol: string) {
  const sep = eol === 'mixed' ? '\n' : eol;
  return EditorState.create({ doc: text, extensions: [
    common, language.of([]), locked.of(EditorState.readOnly.of(!status.plan)), indentUnit.of(indentOf(text)),
    sep ? [EditorState.lineSeparator.of(sep), EditorView.clipboardInputFilter.of((s) => s.replace(/\r\n?|\n/g, sep))] : [],
    ['md', 'txt', 'markdown'].includes(ext(path)) ? EditorView.lineWrapping : [],
  ] });
}
async function highlight(d: Doc) {
  const lang = languageOf(d.path);
  if (!lang || !d.state || stateOf(d).doc.length > HIGHLIGHT_MAX) return;
  try { const support = await lang.load(); if (docs.includes(d)) apply(d, { effects: language.reconfigure(support) }); } catch { /* без подсветки файл всё равно можно править */ }
}

/* ---------- чтение ---------- */
async function load(path: string): Promise<{ text: string; rev: string }> {
  const r = await send(ide('file', { path })), rev = r.headers.get('X-Ide-Rev') || '', bytes = new Uint8Array(await r.arrayBuffer());
  if (bytes.subarray(0, 8000).includes(0)) throw new ApiError('binary', 0, {});
  // fatal: чужая кодировка не должна молча превратиться в «�» и записаться обратно; ignoreBOM: метка остаётся в тексте
  try { return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes), rev }; } catch { throw new ApiError('binary', 0, {}); }
}

const opening = new Map<string, Promise<Doc | null>>();
export function open(path: string, at?: { line: number; from: number; len: number }): Promise<Doc | null> {
  const ready = opened(path);
  const job = ready ? Promise.resolve(ready) : opening.get(path) ?? read(path).finally(() => opening.delete(path));
  if (!ready) opening.set(path, job);
  latest = path;
  return job.then((d) => {
    if (d && latest === path) { show(d); if (at && d.kind === 'text') reveal(at); }
    return d;
  });
}
let latest = ''; // пока файл читался, могли выбрать другой

async function read(path: string, quiet = false): Promise<Doc | null> {
  const d: Doc = { path, kind: 'none', note: '', state: null, scroll: null, eol: '\n', rev: '', seen: '', disk: '', tried: null, edits: 0, kept: 0, since: 0, timer: 0, job: null, trouble: '' };
  if (IMAGES.has(ext(path))) d.kind = 'image';
  else try {
    const { text, rev } = await load(path), eol = eolOf(text);
    Object.assign(d, { kind: 'text', state: makeState(path, text, eol), eol: eol === '\r\n' ? eol : '\n', rev, seen: rev, disk: text });
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    if (e.code === 'binary') d.note = t('binary'); else if (e.code === 'big') d.note = t('tooBig'); else { if (!quiet) toast(e.message, true); return null; }
  }
  docs.push(d); void highlight(d); layoutChanged();
  return d;
}

function reveal({ line, from, len }: { line: number; from: number; len: number }) {
  const l = view.state.doc.line(Math.min(line, view.state.doc.lines)), start = Math.min(l.from + from, l.to);
  view.dispatch({ selection: { anchor: start, head: Math.min(start + len, l.to) }, effects: EditorView.scrollIntoView(start, { y: 'center' }) });
  view.focus();
}

/* ---------- сохранение ---------- */
function changed(d: Doc) {
  const first = !isDirty(d) || d.trouble === 'failed';
  if (first) d.since = Date.now();
  d.edits++;
  if (d.trouble === 'failed') d.trouble = '';
  plan(d); emit('edit', d); if (first) paintTabs();
}
function plan(d: Doc, wait = Math.min(SAVE_AFTER, Math.max(0, d.since + SAVE_AT_LEAST - Date.now()))) {
  clearTimeout(d.timer);
  if (d.trouble === 'conflict' || d.trouble === 'gone') return;
  d.timer = window.setTimeout(() => void save(d), wait);
}
/** Сохраняет правки. Запросы одного файла идут строго по одному; true — на диске то же, что в редакторе. */
export async function save(d: Doc): Promise<boolean> {
  clearTimeout(d.timer);
  if (d.job) { const ok = await d.job; return ok && isDirty(d) ? save(d) : ok; }
  if (!isDirty(d)) return true;
  if (d.kind !== 'text' || d.trouble === 'conflict' || d.trouble === 'gone' || !docs.includes(d)) return false;
  d.job = write(d, d.rev);
  showStatus();
  try { return await d.job; } finally { d.job = null; if (isDirty(d) && !d.trouble) plan(d); paintTabs(); showStatus(); }
}
async function write(d: Doc, rev: string): Promise<boolean> {
  const edit = d.edits, text = textOf(d);
  try {
    const r = await (await send(ide('file', { path: d.path, rev }), { method: 'PUT', body: text })).json() as { rev: string };
    settle(d, r.rev, text, edit);
    return true;
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    if (e.code === 'conflict') return resolve(d, text, edit);
    if (e.temporary) { d.trouble = 'offline'; d.tried = text; plan(d, RETRY); } else { d.trouble = 'failed'; toast(`${base(d.path)}: ${e.message}`, true); }
    return false;
  }
}
function settle(d: Doc, rev: string, text: string, edit: number) {
  Object.assign(d, { rev, seen: rev, disk: text, tried: null, kept: edit, since: Date.now(), trouble: '' });
  emit('saved', d);
}
// На диске не та версия, на которой основан текст. Настоящий конфликт решает человек, мнимые разбираются сами.
async function resolve(d: Doc, sent: string, edit: number): Promise<boolean> {
  let disk;
  try { disk = await load(d.path); } catch (e) {
    d.trouble = e instanceof ApiError && e.temporary ? 'offline' : 'gone';
    if (d.trouble === 'offline') plan(d, RETRY); else paintBar();
    return false;
  }
  if (disk.text === sent) { settle(d, disk.rev, sent, edit); return true; } // ответ на прошлое сохранение потерялся
  if (disk.text === d.disk || disk.text === d.tried) { d.rev = d.seen = disk.rev; d.disk = disk.text; return write(d, disk.rev); } // изменилось только время файла
  d.trouble = 'conflict'; paintBar();
  return false;
}
async function keepMine(d: Doc) {
  d.trouble = ''; paintBar();
  d.job = write(d, '*');
  try { await d.job; } finally { d.job = null; if (isDirty(d) && !d.trouble) plan(d); paintTabs(); showStatus(); }
}
function replaceText(d: Doc, text: string) {
  const next = split(text), now = stateOf(d).doc, a = now.toString(), b = next.toString();
  if (a === b) return;
  // Меняется только отличающаяся середина: курсор, прокрутка и отмена остаются на месте.
  let from = 0, end = 0;
  const max = Math.min(a.length, b.length);
  while (from < max && a.charCodeAt(from) === b.charCodeAt(from)) from++;
  while (end < max - from && a.charCodeAt(a.length - 1 - end) === b.charCodeAt(b.length - 1 - end)) end++;
  apply(d, { changes: { from, to: a.length - end, insert: next.slice(from, b.length - end) }, annotations: External.of(true) });
}
async function takeDisk(d: Doc) {
  const edit = d.edits;
  try {
    const { text, rev } = await load(d.path);
    if (d.edits !== edit) return; // пока файл читался, человек продолжил печатать: разберёмся при сохранении
    if (eolOf(text) !== eolOf(d.disk) || eolOf(text) === 'mixed') { d.state = makeState(d.path, text, eolOf(text)); d.eol = eolOf(text) === '\r\n' ? '\r\n' : '\n'; if (d === current) view.setState(d.state); void highlight(d); } else replaceText(d, text);
    settle(d, rev, text, d.edits);
    paintBar(); paintTabs(); showStatus();
  } catch (e) { if (e instanceof ApiError && !e.temporary) { d.trouble = 'gone'; paintBar(); } }
}
/** Сервер сообщил, что файл изменился: это терминал, модель в чате или другая вкладка. */
export async function onDisk(changes: Record<string, string>) {
  for (const [path, rev] of Object.entries(changes)) {
    const d = opened(path); if (!d || d.kind !== 'text') continue;
    if (d.job) await d.job;
    if (rev === d.rev) continue;
    d.seen = rev;
    if (isDirty(d)) void save(d); // сервер откажет, и resolve() разберётся
    else if (rev) await takeDisk(d);
    else paintTabs();
  }
}

/* ---------- вкладки ---------- */
function layoutChanged() { remember('tabs', docs.map((d) => d.path)); emit('set', undefined); }
export function show(d: Doc) {
  if (d !== current) {
    if (current?.kind === 'text') { current.state = view.state; current.scroll = view.scrollSnapshot(); }
    current = d;
    if (d.kind === 'text') { view.setState(d.state!); if (d.scroll) view.dispatch({ effects: d.scroll }); }
    remember('active', d.path); emit('open', d);
  }
  paint();
  if (d.kind === 'text' && matchMedia('(pointer:fine)').matches) view.focus();
}
export async function close(d: Doc, force = false) {
  if (!force && isDirty(d) && !(await save(d)) && !(await confirm(t('leaveAsk', { p: base(d.path) }), t('closeTab'), true))) return;
  const i = docs.indexOf(d); if (i < 0) return;
  clearTimeout(d.timer); docs.splice(i, 1);
  if (d === current) {
    current = null;
    const next = docs[Math.min(i, docs.length - 1)];
    if (next) show(next); else { remember('active', ''); emit('open', null); paint(); }
  } else paintTabs();
  layoutChanged();
}
/** Файл или папку переименовали (to) либо удалили (to === null). */
export async function moved(from: string, to: string | null) {
  for (const d of docs.filter((x) => inside(x.path, from))) {
    if (to == null) { await close(d, true); continue; }
    d.path = to + d.path.slice(from.length);
    void highlight(d);
    if (d === current) emit('open', d);
  }
  paint(); layoutChanged();
}
/** Перед переименованием правки должны оказаться на диске. */
/** Сохраняет всё, что ещё не записано: модель читает файлы с диска. */
export const flushAll = async () => { await Promise.all(docs.filter(isDirty).map(save)); };
export const flush = async (under: string) => (await Promise.all(docs.filter((d) => inside(d.path, under)).map(save))).every(Boolean);

function paintTabs() {
  const bar = $('tabs');
  const names = new Map<string, number>();
  for (const d of docs) names.set(base(d.path), (names.get(base(d.path)) || 0) + 1);
  bar.replaceChildren(...docs.map((d) => {
    const name = base(d.path), lost = d.trouble === 'gone' || (d.kind === 'text' && !d.seen);
    const tab = el('div', { class: 'tab' + (d === current ? ' on' : '') + (isDirty(d) ? ' dirty' : '') + (lost ? ' lost' : ''), title: d.path },
      el('button', { type: 'button', role: 'tab', 'aria-selected': String(d === current), onclick: () => show(d) }, name, names.get(name)! > 1 && el('small', {}, base(d.path.slice(0, -name.length - 1)) || '~')),
      button('close', t('close') + ' ' + name, () => void close(d), 'x'));
    tab.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); void close(d); } });
    return tab;
  }));
  bar.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
function paintBar() {
  const bar = $('conflict'), d = current;
  bar.hidden = !d || (d.trouble !== 'conflict' && d.trouble !== 'gone');
  if (!d || bar.hidden) return;
  const act = (label: string, run: () => void, cls = '') => el('button', { type: 'button', class: 'btn ' + cls, onclick: run }, label);
  bar.replaceChildren(el('span', {}, t(d.trouble === 'gone' ? 'gone' : 'conflict', { p: base(d.path) })),
    ...(d.trouble === 'gone' ? [act(t('recreate'), () => void keepMine(d), 'pri'), act(t('closeTab'), () => void close(d, true))]
      : [act(t('keepMine'), () => void keepMine(d), 'pri'), act(t('takeDisk'), () => void takeDisk(d))]));
}
export function showStatus() {
  const d = current, box = $('state');
  if (!d || d.kind !== 'text') { $('pos').textContent = ''; $('lang').textContent = ''; box.textContent = ''; box.className = ''; return; }
  const head = view.state.selection.main.head, line = view.state.doc.lineAt(head);
  $('pos').textContent = t('line', { l: line.number, c: head - line.from + 1 });
  $('lang').textContent = [languageOf(d.path)?.name, d.eol === '\r\n' ? 'CRLF' : ''].filter(Boolean).join(' · ');
  const [text, cls] = !status.plan ? [t('readOnly'), ''] : d.trouble === 'offline' ? [t('offline'), 'bad'] : d.trouble ? [t('unsaved'), 'bad'] : d.job || isDirty(d) ? [t('saving'), ''] : [t('saved'), 'ok'];
  if (box.textContent !== text) box.textContent = text;
  box.className = cls;
}
function paint() {
  const d = current;
  paintTabs(); paintBar(); showStatus();
  $('editor').hidden = d?.kind !== 'text';
  const side = $('viewer');
  side.hidden = d?.kind === 'text';
  if (!d) { side.replaceChildren($('welcome')); return; }
  if (d.kind === 'text') return;
  const url = '/api/cloud/file?path=' + encodeURIComponent('~/' + d.path);
  side.replaceChildren($('welcome'), d.kind === 'image' ? el('img', { src: url + '&inline=1', alt: base(d.path) })
    : el('div', { class: 'note' }, icon('file'), el('p', {}, d.note), el('a', { class: 'btn', href: url, download: base(d.path) }, t('download'))));
}

/** Вставляет текст вместо выделения; отменяется одним Ctrl+Z. */
export function insert(text: string): string | null {
  if (current?.kind !== 'text' || view.state.readOnly) return null;
  view.dispatch(view.state.replaceSelection(split(text)), { scrollIntoView: true }); view.focus();
  return base(current.path);
}
export const focusEditor = () => { if (current?.kind === 'text') view.focus(); };

export async function start() {
  view = new EditorView({ parent: $('editor'), state: EditorState.create({}) });
  // Закрытие страницы: правки уходят вместе с ней. keepalive ограничен 64 КБ, поэтому про большие файлы браузер переспросит.
  addEventListener('visibilitychange', () => { if (document.hidden) for (const d of docs) if (isDirty(d) && !d.job) void save(d); });
  addEventListener('pagehide', () => {
    for (const d of docs) if (isDirty(d) && !d.job && !d.trouble) { const body = textOf(d); if (body.length < TINY) void fetch(ide('file', { path: d.path, rev: d.rev }), { method: 'PUT', body, keepalive: true }); }
  });
  addEventListener('beforeunload', (e) => { if (docs.some((d) => isDirty(d) && (d.job || d.trouble || stateOf(d).doc.length >= TINY))) e.preventDefault(); });
  const last = recall('active', '');
  const paths = recall<string[]>('tabs', []).slice(0, 20);
  await Promise.all(paths.map((p) => read(p, true).catch(() => null)));
  docs.sort((a, b) => paths.indexOf(a.path) - paths.indexOf(b.path)); layoutChanged();
  const d = opened(last) ?? docs[0];
  if (d) show(d); else paint();
}
