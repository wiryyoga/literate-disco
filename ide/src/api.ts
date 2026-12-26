import { known, t } from './i18n';

export const me = (window as unknown as { ME: { id: string; name: string } }).ME;

export class ApiError extends Error {
  constructor(readonly code: string, readonly status: number, readonly data: Record<string, unknown>) {
    super(known('e.' + code) ? t(('e.' + code) as 'e.other') : typeof data.error === 'string' ? data.error : t('e.other', { s: status }));
  }
  /** Сервер недоступен или перезапускается: то же самое стоит повторить позже. */
  get temporary() { return this.code === 'network' || this.code === 'helper' || this.code === 'busy' || [502, 503, 504].includes(this.status); }
}

/** fetch, который отличает обрыв связи от ответа с ошибкой. Владельца вкладки к запросу добавляет account-guard.js. */
export async function send(url: string, init: RequestInit = {}): Promise<Response> {
  let r: Response;
  try { r = await fetch(url, init); } catch (e) {
    if (init.signal?.aborted) throw e;
    throw new ApiError('network', 0, {});
  }
  if (r.ok) return r;
  if (r.status === 401) { location.href = '/login'; }
  const data = await r.json().catch(() => ({})) as Record<string, unknown>;
  throw new ApiError(typeof data.code === 'string' ? data.code : 'other', r.status, data);
}

export async function get<T>(url: string, signal?: AbortSignal): Promise<T> {
  return await (await send(url, { signal: signal ?? null })).json() as T;
}
export async function post<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> {
  return await (await send(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: signal ?? null })).json() as T;
}
export const ide = (route: string, params: Record<string, string> = {}) => `/api/ide/${route}?${new URLSearchParams(params)}`;

/** Ответ, который приходит построчно: каждая строка — отдельный JSON. */
export async function lines(r: Response, on: (value: any) => void) {
  const reader = r.body!.getReader(), decoder = new TextDecoder();
  let rest = '';
  for (;;) {
    const { done, value } = await reader.read();
    const parts = (rest + decoder.decode(value, { stream: !done })).split('\n');
    rest = done ? '' : parts.pop()!;
    for (const line of parts) if (line.trim().startsWith('{')) on(JSON.parse(line));
    if (done) return;
  }
}

export interface Status { plan: boolean; cloud: boolean; helper: boolean; preview: boolean; planId: string }
export const status: Status = { plan: false, cloud: false, helper: false, preview: false, planId: '' };
export const loadStatus = async () => Object.assign(status, await get<Status>(ide('status')));

// Настройки вкладок и размеров — свои у каждого аккаунта
const KEY = 'premier:ide:' + me.id;
let store: Record<string, unknown> = {};
try { store = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { /* хранилище недоступно или повреждено */ }
export const recall = <T>(name: string, fallback: T): T => (store[name] as T | undefined) ?? fallback;
export function remember(name: string, value: unknown) {
  store[name] = value;
  try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* приватный режим */ }
}

export const base = (p: string) => p.slice(p.lastIndexOf('/') + 1);
export const dirOf = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf('/')));
export const join = (dir: string, name: string) => (dir ? dir + '/' + name : name);
export const ext = (p: string) => /\.([^./]+)$/.exec(p)?.[1]?.toLowerCase() ?? '';
export const inside = (p: string, dir: string) => p === dir || p.startsWith(dir + '/');
