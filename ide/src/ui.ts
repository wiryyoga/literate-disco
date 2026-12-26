import { t } from './i18n';

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

type Child = Node | string | null | false | undefined;
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'class') e.className = String(v);
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  e.append(...children.filter((c): c is Node | string => c != null && c !== false));
  return e;
}

const ICONS: Record<string, string> = {
  file: 'M4 1.5h5L12.5 5v9.5H4zM9 1.5V5h3.5', folder: 'M1.5 3.5h4.2l1.6 1.8h7.2v7.7h-13z', chevron: 'M6 4l4 4-4 4', plus: 'M8 3v10M3 8h10', close: 'M4 4l8 8M12 4l-8 8',
  dots: 'M3.5 8h.01M8 8h.01M12.5 8h.01', upload: 'M8 11V3M4.5 6L8 2.5 11.5 6M2.5 10.5v3h11v-3', eye: 'M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8zM8 10a2 2 0 100-4 2 2 0 000 4',
  search: 'M7 11.5a4.5 4.5 0 100-9 4.5 4.5 0 000 9zM10.5 10.5L14 14', terminal: 'M2.5 4l4 4-4 4M8 12.5h5.5', play: 'M4.5 2.5v11l9-5.5z', reload: 'M13 8a5 5 0 11-1.6-3.7M13 1.8v3h-3',
  external: 'M6.5 3.5h-4v10h10v-4M9 2.5h4.5V7M13.5 2.5L7 9', spark: 'M8 1.5l1.6 4.9L14.5 8l-4.9 1.6L8 14.5l-1.6-4.9L1.5 8l4.9-1.6z', send: 'M8 13.5v-11M3.5 7L8 2.5 12.5 7', stop: 'M4.5 4.5h7v7h-7z',
  back: 'M9.5 3.5L5 8l4.5 4.5', newFolder: 'M1.5 3.5h4.2l1.6 1.8h7.2v7.7h-13zM8 7.2v3.8M6.1 9.1h3.8', code: 'M5.5 4L1.5 8l4 4M10.5 4l4 4-4 4',
};
export function icon(name: string) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16'); svg.setAttribute('class', 'ic'); svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', ICONS[name] ?? ''); svg.append(p);
  return svg;
}
export const button = (name: string, title: string, onclick: () => void, cls = '') => el('button', { type: 'button', class: 'ib ' + cls, title, 'aria-label': title, onclick }, icon(name));

let toastTimer = 0;
export function toast(text: string, bad = false) {
  const box = $('toast');
  box.textContent = text; box.className = 'show' + (bad ? ' bad' : '');
  clearTimeout(toastTimer); toastTimer = window.setTimeout(() => { box.className = ''; }, bad ? 7000 : 3000);
}

export interface MenuItem { label: string; run: () => void; danger?: boolean; checked?: boolean }
export function menu(x: number, y: number, items: MenuItem[]) {
  document.querySelector('.menu')?.remove();
  const back = document.activeElement as HTMLElement | null;
  const box = el('div', { class: 'menu', role: 'menu' });
  const done = () => { box.remove(); removeEventListener('pointerdown', outside, true); };
  const outside = (e: Event) => { if (!box.contains(e.target as Node)) done(); };
  for (const it of items) box.append(el('button', { type: 'button', role: it.checked == null ? 'menuitem' : 'menuitemcheckbox', 'aria-checked': it.checked == null ? null : String(it.checked), class: it.danger ? 'danger' : '', onclick: () => { done(); it.run(); } }, it.label));
  box.addEventListener('keydown', (e) => {
    const all = [...box.children] as HTMLElement[], i = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); done(); back?.focus(); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); all.at((i + (e.key === 'ArrowDown' ? 1 : -1)) % all.length)?.focus(); }
  });
  document.body.append(box);
  box.style.left = Math.max(4, Math.min(x, innerWidth - box.offsetWidth - 4)) + 'px';
  box.style.top = Math.max(4, Math.min(y, innerHeight - box.offsetHeight - 4)) + 'px';
  addEventListener('pointerdown', outside, true);
  (box.firstElementChild as HTMLElement | null)?.focus();
}

function dialog<T>(content: (close: (v: T | null) => void) => Child[]): Promise<T | null> {
  return new Promise((ok) => {
    let result: T | null = null;
    const d = el('dialog', { class: 'dlg' });
    d.append(...content((v) => { result = v; d.close(); }).filter((c): c is Node | string => !!c));
    d.addEventListener('close', () => { d.remove(); ok(result); });
    document.body.append(d); d.showModal();
  });
}
export const confirm = (text: string, yes: string, danger = false) => dialog<boolean>((close) => [
  el('p', {}, text),
  el('div', { class: 'row' }, el('button', { type: 'button', class: 'btn', onclick: () => close(null) }, t('cancel')), el('button', { type: 'button', class: 'btn ' + (danger ? 'danger' : 'pri'), autofocus: true, onclick: () => close(true) }, yes)),
]);

/** Спрашивает имя файла или папки. Выделяется часть до расширения. */
export const askName = (title: string, hint: string, yes: string, value = '') => dialog<string>((close) => {
  const input = el('input', { class: 'inp', value, 'aria-label': title, spellcheck: 'false', autocomplete: 'off', maxlength: 200, autofocus: true });
  const error = el('p', { class: 'err', role: 'alert' });
  const form = el('form', {}, el('h2', {}, title), hint && el('p', { class: 'dim' }, hint), input, error,
    el('div', { class: 'row' }, el('button', { type: 'button', class: 'btn', onclick: () => close(null) }, t('cancel')), el('button', { class: 'btn pri' }, yes)));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = input.value.trim();
    if (!name) return;
    if (name === '.' || name === '..' || /[/\0]/.test(name)) { error.textContent = t('badName'); return; }
    close(name);
  });
  const dot = value.lastIndexOf('.');
  queueMicrotask(() => requestAnimationFrame(() => input.setSelectionRange(0, dot > 0 ? dot : value.length)));
  return [form];
});

/** Перетаскиваемая граница панели: стрелки на клавиатуре делают то же самое. */
export function splitter(bar: HTMLElement, vertical: boolean, size: () => number, set: (px: number) => void, sign: 1 | -1) {
  bar.addEventListener('pointerdown', (e) => {
    e.preventDefault(); bar.setPointerCapture(e.pointerId);
    const from = vertical ? e.clientY : e.clientX, was = size();
    document.body.classList.add('dragging'); // iframe превью не должен перехватывать указатель
    const move = (m: PointerEvent) => set(was + sign * ((vertical ? m.clientY : m.clientX) - from));
    const up = () => { document.body.classList.remove('dragging'); bar.removeEventListener('pointermove', move); };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('lostpointercapture', up, { once: true });
  });
  bar.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (d) { e.preventDefault(); set(size() + sign * d * 20); }
  });
}
