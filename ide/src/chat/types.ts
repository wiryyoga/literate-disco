// Разговор хранится там же, где чаты сайта: { id, title, msgs: [{ id, r: 'u' | 'a', t }] }. Поля приложения сайт не трогает.
export type Mode = 'agent' | 'plan' | 'chat';
export interface Edit { id: number; kind: string; path: string; dest?: string; add: number; del: number; undone?: boolean }
export type ToolState = 'run' | 'ok' | 'err' | 'no' | 'ask' | 'skip' | 'stop';
export interface ToolPart {
  k: 'tool'; name: string; st: ToolState; at?: number; seq?: number; cid?: string; a?: Record<string, string>; out?: string; ms?: number; code?: number | null;
  why?: string; edit?: Edit; url?: string; port?: number; img?: string; web?: boolean;
}
export type Part = ToolPart
  | { k: 'text'; t: string }
  | { k: 'think'; t: string; ms?: number; at?: number; tag?: boolean }
  | { k: 'note'; t: string }
  | { k: 'info'; t: string; bad?: boolean }
  | { k: 'ctx'; n: number; t: string }
  | { k: 'img'; url: string; alt: string };
export interface PlanItem { id: number; text: string; status: string }
export interface Msg {
  id: string; r: 'u' | 'a'; t: string;
  files?: { name: string; text: string }[]; images?: string[]; up?: string[]; mode?: Mode;
  parts?: Part[]; m?: string; effort?: string; sentAt?: number; dur?: number; err?: string; taskId?: string; pendingGen?: number; cancelled?: boolean; more?: boolean;
  plan?: { title: string; items: PlanItem[] }; src?: { n: number; title: string; url: string }[]; dl?: { path: string; name: string }[];
  /** Служебный запрос «сжать разговор»: в истории для модели не участвует. */
  sys?: boolean;
  wait?: { q: string; at: number };
}
export interface Chat {
  id: string; title: string; msgs: Msg[]; app?: string; folder?: string; pin?: boolean; mode?: Mode; model?: string; effort?: string;
  ctx?: { used: number; limit: number }; q?: { id: string; t: string; on?: boolean }[]; proj?: string | null;
}
export interface Meta { id: string; v: number; at: number; title: string; app?: string | null; folder?: string | null; pin: boolean; live?: number | null }
export interface Model {
  id: string; name: string; vision: boolean; plans?: string[]; def?: boolean; logo?: string; efforts?: string[]; effortDefault?: string; free?: boolean;
  card?: { developer?: string; description?: string; descriptionEn?: string; intelligence?: number; speed?: number };
}

export const uid = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join(''); // randomUUID нет на http
export const textOf = (m: Msg) => (m.parts?.length ? m.parts.filter((p) => p.k === 'text').map((p) => p.t.trim()).filter(Boolean).join('\n\n') : m.t);
export const editsOf = (m: Msg) => (m.parts ?? []).flatMap((p) => (p.k === 'tool' && p.edit ? [p.edit] : []));
