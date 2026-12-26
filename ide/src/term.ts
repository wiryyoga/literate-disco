// Терминалы: та же bash в облачном компьютере, что и в чате (/api/cloud/tty). xterm.js скачивается при первом открытии.
import { me } from './api';
import { t } from './i18n';
import { $, button, confirm, el, toast } from './ui';

interface XTerm {
  cols: number; rows: number; options: { theme?: unknown };
  open(e: HTMLElement): void; write(d: string | Uint8Array): void; focus(): void; dispose(): void; loadAddon(a: unknown): void;
  onData(fn: (d: string) => void): void; onResize(fn: (s: { cols: number; rows: number }) => void): void;
}
interface Session { n: number; box: HTMLElement; term: XTerm; fit: { fit(): void }; ws: WebSocket | null; queue: string }
declare const Terminal: new (o: unknown) => XTerm;
declare const FitAddon: { FitAddon: new () => { fit(): void } };

const MAX = 3; // столько же разрешает сервер
const all: Session[] = [];
let current: Session | null = null, ready: Promise<void> | null = null;

const tag = (e: HTMLScriptElement | HTMLLinkElement) => new Promise<void>((ok, no) => { e.onload = () => ok(); e.onerror = () => no(new Error(t('e.network'))); document.head.append(e); });
const library = () => ready ??= (async () => {
  await Promise.all([tag(el('link', { rel: 'stylesheet', href: '/vendor/xterm/xterm.css?v=5.5.0' })), tag(el('script', { src: '/vendor/xterm/xterm.js?v=5.5.0' }))]);
  await tag(el('script', { src: '/vendor/xterm/addon-fit.js?v=0.10.0' }));
  await document.fonts.load('13px "JetBrains Mono"').catch(() => {}); // до измерения ячейки
})().catch((e) => { ready = null; throw e; });

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
function theme() {
  const x: Record<string, string> = { background: css('--core-term-bg'), foreground: css('--core-term-fg'), cursor: css('--core-term-cursor'), cursorAccent: css('--core-term-bg'), selectionBackground: css('--core-term-select') };
  for (const c of ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white']) { x[c] = css('--core-term-' + c); x['bright' + c[0]!.toUpperCase() + c.slice(1)] = css('--core-term-bright-' + c) || x[c]!; }
  return x;
}

function connect(s: Session) {
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/cloud/tty?cols=${s.term.cols}&rows=${s.term.rows}&owner=${encodeURIComponent(me.id)}`);
  ws.binaryType = 'arraybuffer'; s.ws = ws;
  ws.onmessage = (e) => {
    s.term.write(typeof e.data === 'string' ? e.data : new Uint8Array(e.data as ArrayBuffer));
    if (s.queue && ws.readyState === 1) { ws.send(JSON.stringify({ d: s.queue })); s.queue = ''; } // bash показал приглашение — можно вводить
  };
  ws.onclose = () => { if (s.ws !== ws) return; s.ws = null; s.term.write(`\r\n\x1b[2m[${t('termClosed')}]\x1b[0m\r\n`); };
}
let dir = '';
export const setDir = (d: string) => { dir = d; };
export async function create(command = '') {
  command = [dir && `cd ~/'${dir.replace(/'/g, "'\\''")}'`, command].filter(Boolean).join(' && ');
  if (all.length >= MAX) { toast(t('termMax'), true); return; }
  try { await library(); } catch (e) { toast((e as Error).message, true); return; }
  if (all.length >= MAX) return;
  const box = el('div', { class: 'xt' }); $('terms').append(box);
  const linkHandler = { activate: async (_: Event, uri: string) => { if (/^https?:/.test(uri) && await confirm(t('openLink', { u: uri }), t('open'))) window.open(uri, '_blank', 'noopener'); } };
  const term = new Terminal({ cursorBlink: true, fontSize: 13, lineHeight: 1.25, fontFamily: css('--core-font-machine'), scrollback: 5000, theme: theme(), linkHandler }), fit = new FitAddon.FitAddon();
  let n = 1; while (all.some((s) => s.n === n)) n++;
  const s: Session = { n, box, term, fit, ws: null, queue: command ? command + '\n' : '' };
  all.push(s); show(s);
  term.loadAddon(fit); term.open(box);
  term.onData((d) => { if (s.ws?.readyState === 1) s.ws.send(JSON.stringify({ d })); else if (!s.ws && d === '\r') connect(s); });
  term.onResize(({ cols, rows }) => { if (s.ws?.readyState === 1) s.ws.send(JSON.stringify({ r: [cols, rows] })); });
  new ResizeObserver(() => { if (box.offsetWidth && box.offsetHeight) fit.fit(); }).observe(box);
  fit.fit(); connect(s); term.focus();
}
function show(s: Session | null) {
  current = s;
  for (const x of all) x.box.hidden = x !== s;
  $('termTabs').replaceChildren(...all.map((x) => el('div', { class: 'tab' + (x === s ? ' on' : '') },
    el('button', { type: 'button', role: 'tab', 'aria-selected': String(x === s), onclick: () => { show(x); x.term.focus(); } }, t('termTab', { n: x.n })), button('close', t('close'), () => close(x), 'x'))));
}
function close(s: Session) {
  const i = all.indexOf(s); all.splice(i, 1);
  const ws = s.ws; s.ws = null; ws?.close(); s.term.dispose(); s.box.remove();
  show(s === current ? all[Math.max(0, i - 1)] ?? null : current);
  if (!all.length) onEmpty();
}
let onEmpty = () => {};
export function start(empty: () => void) {
  onEmpty = empty;
  const paint = () => { for (const s of all) s.term.options.theme = theme(); };
  matchMedia('(prefers-color-scheme:light)').addEventListener('change', paint);
}
export const opened = () => { if (!all.length) void create(); else current?.term.focus(); };
