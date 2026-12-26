// Разговоры: список с сервера, загрузка по одному, сохранение с проверкой версии. Два окна не затирают друг друга.
import { ApiError, get, ide, recall, remember, send } from '../api';
import { t } from '../i18n';
import { toast } from '../ui';
import { textOf, uid, type Chat, type Meta, type Mode, type Msg } from './types';

export let list: Meta[] = [];
const open = new Map<string, Chat>(), version = new Map<string, number>(), timers = new Map<string, number>(), saving = new Map<string, Promise<void>>();
type Listener = (id: string) => void;
const onList: (() => void)[] = [], onChat: Listener[] = [];
export const watchList = (fn: () => void) => { onList.push(fn); };
export const watchChat = (fn: Listener) => { onChat.push(fn); };
export const listChanged = () => { for (const f of onList) f(); };
export const changed = (id: string) => { for (const f of onChat) f(id); };

export async function loadList() {
  const { chats } = await get<{ chats: Meta[] }>(ide('chats'));
  const local = list.filter((m) => !m.v && open.has(m.id) && !chats.some((c) => c.id === m.id)); // ещё не сохранённые
  list = [...local, ...chats]; listChanged();
}
export const find = async (q: string, signal: AbortSignal) => new Set((await get<{ ids: string[] }>(ide('chats', { q }), signal)).ids);
export const opened = (id: string) => open.get(id);
export const metaOf = (id: string) => list.find((m) => m.id === id);

export async function load(id: string, fresh = false): Promise<Chat> {
  const have = open.get(id); if (have && !fresh) return have;
  const { v, data } = await get<{ v: number; data: Chat }>(ide('chat', { id }));
  data.msgs ??= []; version.set(id, v);
  if (have) { for (const k of Object.keys(have)) delete (have as unknown as Record<string, unknown>)[k]; Object.assign(have, data); changed(id); return have; }
  open.set(id, data); return data;
}
export function create(folder: string, mode: Mode): Chat {
  const c: Chat = { id: uid(), title: '', msgs: [], app: 'ide', mode, ...(folder ? { folder } : {}) };
  open.set(c.id, c); return c;
}
/** Разговор появляется в списке, когда в нём есть первое сообщение. */
function touch(c: Chat) {
  const old = metaOf(c.id), live = c.msgs.at(-1)?.pendingGen ?? null;
  const m: Meta = { id: c.id, v: version.get(c.id) ?? 0, at: Date.now(), title: c.title, app: c.app ?? null, folder: c.folder ?? null, pin: !!c.pin, live };
  list = [m, ...list.filter((x) => x !== old)]; listChanged();
}

const MAX = 7.5e6, SOFT = 2e6;
// Сервер хранит до 8 МБ на разговор. Сначала сокращается вывод старых команд, потом убираются старые картинки: память модели это не меняет.
function pack(c: Chat) {
  const strip = (m: Msg) => { const { wait: _, ...rest } = m; return { ...rest, t: textOf(m) }; };
  const body = { ...c, msgs: c.msgs.map(strip) };
  if (JSON.stringify(body).length > SOFT) for (const m of body.msgs.slice(0, -10)) m.parts = m.parts?.map((p) => (p.k === 'tool' && p.out ? { ...p, out: p.out.slice(0, 300) } : p.k === 'think' ? { ...p, t: p.t.slice(0, 1000) } : p))!;
  for (const m of body.msgs) { if (JSON.stringify(body).length <= MAX) break; if (m.images && m !== body.msgs.at(-1)) { const { images: _, ...rest } = m; body.msgs[body.msgs.indexOf(m)] = rest as typeof m; } }
  for (const m of body.msgs) if (!m.parts) delete m.parts;
  return body;
}
async function push(id: string) {
  const c = open.get(id); if (!c || !c.msgs.length) return;
  try {
    const r = await send(ide('chat'), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ base: version.get(id) ?? 0, data: pack(c) }) });
    const { v } = await r.json() as { v: number }; version.set(id, v); const m = metaOf(id); if (m) m.v = v;
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    if (e.code === 'conflict') { // разговор продолжили в другом окне: добавляем его сообщения к своим
      const theirs = e.data.data as Chat, known = new Set(c.msgs.map((m) => m.id)), extra = theirs.msgs.filter((m) => !known.has(m.id));
      version.set(id, e.data.v as number);
      if (extra.length) { const at = c.msgs.findIndex((m) => !theirs.msgs.some((x) => x.id === m.id)); c.msgs.splice(at < 0 ? c.msgs.length : at, 0, ...extra); changed(id); }
      return push(id);
    }
    if (e.temporary) { save(id, 5000); return; }
    toast(t('chatNotSaved', { p: e.message }), true);
  }
}
export function save(id: string, wait = 800) {
  const c = open.get(id); if (!c) return;
  if (c.msgs.length) touch(c);
  clearTimeout(timers.get(id));
  timers.set(id, window.setTimeout(() => { timers.delete(id); const run = (saving.get(id) ?? Promise.resolve()).then(() => push(id)); saving.set(id, run.catch(console.error)); }, wait));
}
addEventListener('beforeunload', (e) => { if (timers.size) e.preventDefault(); });

export async function remove(id: string) {
  clearTimeout(timers.get(id)); timers.delete(id); await saving.get(id);
  if (metaOf(id)?.v || version.has(id)) await send(ide('chat', { id }), { method: 'DELETE' });
  open.delete(id); version.delete(id); list = list.filter((m) => m.id !== id); listChanged();
}
export async function edit(id: string, fields: Partial<Chat>) { const c = await load(id); Object.assign(c, fields); const at = metaOf(id)?.at; save(id, 0); const m = metaOf(id); if (m && at) m.at = at; changed(id); }

/** Список обновляется, пока окно на виду; открытый разговор, продолженный в другом месте, перечитывается. */
export function poll(current: () => string, busy: (id: string) => boolean) {
  const tick = async () => {
    if (document.hidden) return;
    try { await loadList(); } catch { return; }
    const id = current(), m = metaOf(id); if (m && open.has(id) && !busy(id) && !timers.has(id) && m.v > (version.get(id) ?? 0)) await load(id, true).catch(() => {});
  };
  setInterval(() => void tick(), 30000); document.addEventListener('visibilitychange', () => void tick());
}

/* ---------- настройки приложения ---------- */
export interface Settings { web: 'auto' | 'on' | 'off'; check: boolean; about: string; theme: 'auto' | 'light' | 'dark'; notify: boolean; all: boolean }
export const settings: Settings = { web: 'auto', check: true, about: '', theme: 'auto', notify: false, all: false, ...recall<Partial<Settings>>('settings', {}) };
export const setting = <K extends keyof Settings>(k: K, v: Settings[K]) => { settings[k] = v; remember('settings', settings); };
