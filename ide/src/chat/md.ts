// Markdown ответа → DOM. Разметка строится узлами, без innerHTML, поэтому текст модели не может вставить на страницу код.
// Во время печати пересобирается только изменившийся блок, а разбор идёт по частям: длинный ответ не тормозит.
import { parser as base, GFM } from '@lezer/markdown';
import { classHighlighter, highlightCode } from '@lezer/highlight';
import { TreeFragment, type SyntaxNode, type Tree } from '@lezer/common';
import { languageOf } from '../langs';
import { t } from '../i18n';
import { el, icon, toast } from '../ui';

const parser = base.configure(GFM);
export interface Hooks { open: (path: string, line?: number) => void; src?: { n: number; title: string; url: string }[] }

const NAMES: Record<string, string> = { javascript: 'js', typescript: 'ts', python: 'py', bash: 'sh', shell: 'sh', console: 'sh', ruby: 'rb', rust: 'rs', golang: 'go', 'c++': 'cpp', csharp: 'cs', 'c#': 'cs', kotlin: 'kt', markdown: 'md', yml: 'yaml', text: 'txt', plaintext: 'txt', html: 'html' };
export async function paintCode(code: HTMLElement, text: string, name: string) {
  const lang = languageOf('x.' + (NAMES[name] ?? name)); if (!lang || text.length > 60000) return;
  try {
    const tree = (await lang.load()).language.parser.parse(text), out: Node[] = [];
    highlightCode(text, tree, classHighlighter, (s, cls) => out.push(cls ? el('span', { class: cls }, s) : document.createTextNode(s)), () => out.push(document.createTextNode('\n')));
    if (code.textContent === text) code.replaceChildren(...out);
  } catch { /* останется без подсветки */ }
}
export function copy(text: string, b?: HTMLElement) {
  const done = () => { if (b) { b.classList.add('done'); setTimeout(() => b.classList.remove('done'), 1200); } else toast(t('copied')); };
  if (navigator.clipboard) return void navigator.clipboard.writeText(text).then(done, () => toast(t('copyFail'), true));
  const a = el('textarea', { class: 'sr' }); a.value = text; document.body.append(a); a.select(); document.execCommand('copy'); a.remove(); done(); // http без защищённого контекста
}

const PATH = /^(?:~\/|\.{0,2}\/|\/home\/premier\/)?[\w@.-]+(?:\/[\w@.-]+)*\.[A-Za-z]\w{0,9}(?::(\d+))?$/;
function codeSpan(text: string, h: Hooks) {
  const m = PATH.exec(text); if (!m || /^\d|^www\./.test(text)) return el('code', {}, text);
  return el('button', { type: 'button', class: 'path', title: t('openFile'), onclick: () => h.open(text.replace(/:\d+$/, ''), m[1] ? Number(m[1]) : undefined) }, text);
}
function link(url: string, title: string, children: Node[], h: Hooks): Node {
  const file = /^(?:computer|file):\/\/(\/home\/premier\/.+)$/.exec(url);
  if (file) { const p = decodeURI(file[1]!).replace('/home/premier/', ''); return el('a', { href: '/api/cloud/file?path=' + encodeURIComponent('~/' + p), download: p.split('/').pop(), class: 'dl' }, icon('download'), ...children); }
  if (!/^(https?:|mailto:)/i.test(url)) {
    if (/^[a-z][\w+.-]*:/i.test(url)) return el('span', {}, ...children); // javascript: и прочие схемы не открываем
    return el('button', { type: 'button', class: 'path', onclick: () => h.open(decodeURI(url)) }, ...children);
  }
  return el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', title: title || url }, ...children);
}
const ENTITY = document.createElement('textarea');
const entity = (s: string) => { ENTITY.innerHTML = s; return ENTITY.value; }; // textarea не исполняет и не строит разметку

function render(text: string, node: SyntaxNode, h: Hooks): Node[] {
  const out: Node[] = []; let at = node.from;
  const plain = (to: number) => { if (to > at) cite(text.slice(at, to), out, h); at = Math.max(at, to); };
  for (let c = node.firstChild; c; c = c.nextSibling) {
    if (c.from > at) plain(c.from);
    out.push(...one(text, c, h)); at = Math.max(at, c.to);
  }
  plain(node.to);
  return out;
}
function cite(s: string, out: Node[], h: Hooks) {
  if (!h.src?.length) { out.push(document.createTextNode(s)); return; }
  let i = 0;
  for (const m of s.matchAll(/\[(\d{1,3})\]/g)) {
    const x = h.src.find((v) => v.n === Number(m[1])); if (!x || !/^https?:/.test(x.url)) continue;
    out.push(document.createTextNode(s.slice(i, m.index)), el('a', { class: 'cite', href: x.url, target: '_blank', rel: 'noopener noreferrer', title: x.title }, m[1]!)); i = m.index + m[0].length;
  }
  out.push(document.createTextNode(s.slice(i)));
}
const SKIP = /Mark$|^(?:CodeInfo|LinkTitle|TableDelimiter|TaskMarker|LinkReference|LinkLabel|Comment|CommentBlock|ProcessingInstruction)$/;
const TAG: Record<string, 'p' | 'em' | 'strong' | 'del' | 'blockquote'> = { Paragraph: 'p', Emphasis: 'em', StrongEmphasis: 'strong', Strikethrough: 'del', Blockquote: 'blockquote' };
function one(text: string, n: SyntaxNode, h: Hooks): Node[] {
  const name = n.name, src = text.slice(n.from, n.to), kids = () => render(text, n, h);
  if (TAG[name]) return [el(TAG[name]!, {}, ...kids())];
  const head = /^(?:ATX|Setext)Heading(\d)$/.exec(name); if (head) { const k = kids(); if (k[0] instanceof Text) k[0].data = k[0].data.trimStart(); return [el(('h' + Math.min(6, Number(head[1]) + 1)) as 'h2', {}, ...k)]; }
  switch (name) {
    case 'InlineCode': return [codeSpan(src.replace(/^`+|`+$/g, '').trim(), h)];
    case 'FencedCode': case 'CodeBlock': return [codeBlock(text, n)];
    case 'BulletList': return [el('ul', {}, ...items(text, n, h))];
    case 'OrderedList': { const s = parseInt(src, 10); return [el('ol', { start: s > 1 ? s : null }, ...items(text, n, h))]; }
    case 'Task': { const on = /^\[[xX]\]/.test(src), k = kids(); return [el('label', { class: 'task' }, el('input', { type: 'checkbox', disabled: true, checked: on }), ...k)]; }
    case 'HorizontalRule': return [el('hr')];
    case 'HardBreak': return [el('br')];
    case 'Escape': return [document.createTextNode(src.slice(1))];
    case 'Entity': return [document.createTextNode(entity(src))];
    case 'URL': case 'Autolink': { const u = src.replace(/^<|>$/g, ''); return [link(/^[a-z][\w+.-]*:/i.test(u) ? u : u.includes('@') ? 'mailto:' + u : 'https://' + u, '', [document.createTextNode(u)], h)]; }
    case 'Link': {
      const url = n.getChild('URL'); if (!url) { const out: Node[] = []; cite(src, out, h); return out; }
      const marks = n.getChildren('LinkMark'), title = n.getChild('LinkTitle'), inner: Node[] = []; let at = marks[0]!.to; const end = marks[1]?.from ?? at;
      for (let c = n.firstChild; c; c = c.nextSibling) if (c.from >= at && c.to <= end) { if (c.from > at) inner.push(document.createTextNode(text.slice(at, c.from))); inner.push(...one(text, c, h)); at = c.to; }
      if (end > at) inner.push(document.createTextNode(text.slice(at, end)));
      return [link(text.slice(url.from, url.to).replace(/^<|>$/g, ''), title ? text.slice(title.from + 1, title.to - 1) : '', inner, h)];
    }
    case 'Image': { // чужие картинки сами не загружаются: адрес картинки может унести данные из разговора
      const url = n.getChild('URL'), alt = /^!\[([^\]]*)\]/.exec(src)?.[1] || t('image'); return [url ? link(text.slice(url.from, url.to), '', [document.createTextNode(alt)], h) : document.createTextNode(alt)];
    }
    case 'Table': return [table(text, n, h)];
    case 'HTMLTag': return /^<br\s*\/?>$/i.test(src) ? [el('br')] : [document.createTextNode(src)];
    case 'HTMLBlock': return [el('p', {}, src)];
  }
  if (SKIP.test(name)) return [];
  return kids();
}
function items(text: string, n: SyntaxNode, h: Hooks) {
  return n.getChildren('ListItem').map((li) => {
    const k: Node[] = [], loose = li.getChildren('Paragraph').length > 1;
    for (let c = li.firstChild; c; c = c.nextSibling) k.push(...(c.name === 'Paragraph' && !loose ? render(text, c, h) : one(text, c, h)));
    return el('li', {}, ...k);
  });
}
function table(text: string, n: SyntaxNode, h: Hooks) {
  const align = (text.slice(n.from, n.to).split('\n')[1] ?? '').split('|').map((s) => s.trim()).filter(Boolean).map((s) => (/^:.*:$/.test(s) ? 'center' : /:$/.test(s) ? 'right' : ''));
  const row = (r: SyntaxNode, tag: 'th' | 'td') => el('tr', {}, ...r.getChildren('TableCell').map((c, i) => el(tag, { style: align[i] ? 'text-align:' + align[i] : null }, ...render(text, c, h))));
  const head = n.getChild('TableHeader');
  return el('div', { class: 'tbl' }, el('table', {}, head && el('thead', {}, row(head, 'th')), el('tbody', {}, ...n.getChildren('TableRow').map((r) => row(r, 'td')))));
}
function codeBlock(text: string, n: SyntaxNode) {
  const info = n.getChild('CodeInfo'), name = info ? text.slice(info.from, info.to).split(/[\s{:]/)[0]!.toLowerCase() : '';
  const body = n.getChildren('CodeText').map((c) => text.slice(c.from, c.to)).join(n.name === 'CodeBlock' ? '\n' : ''), code = el('code', {}, body);
  const closed = n.name === 'CodeBlock' || n.getChildren('CodeMark').length > 1; if (closed && name) void paintCode(code, body, name);
  const b = el('button', { type: 'button', class: 'copy', title: t('copy'), 'aria-label': t('copy') }, icon('copy'), icon('check')); b.addEventListener('click', () => copy(body, b));
  return el('div', { class: 'code' }, el('div', { class: 'codebar' }, el('span', {}, name || t('codeWord')), b), el('pre', { tabindex: '0' }, code));
}

/** Блок текста, который умеет дописываться. */
export class Markdown {
  readonly el = el('div', { class: 'md' });
  private text = ''; private tree: Tree | null = null; private blocks: { src: string; nodes: Node[] }[] = []; private cites = 0;
  constructor(private hooks: Hooks) {}
  set(text: string, src?: Hooks['src']) {
    const cites = src?.length ?? 0; if (text === this.text && cites === this.cites) return;
    this.hooks.src = src ?? [];
    const grows = this.tree && text.startsWith(this.text), n = this.text.length;
    const keep = grows ? TreeFragment.applyChanges(TreeFragment.addTree(this.tree!), [{ fromA: n, toA: n, fromB: n, toB: text.length }]) : [];
    this.tree = parser.parse(text, keep); this.text = text;
    if (cites !== this.cites) { this.blocks = []; this.el.replaceChildren(); this.cites = cites; }
    let i = 0;
    for (let c = this.tree.topNode.firstChild; c; c = c.nextSibling, i++) {
      const part = c.name + text.slice(c.from, c.to), old = this.blocks[i]; if (old?.src === part) continue;
      const nodes = one(text, c, this.hooks), after = this.blocks[i + 1]?.nodes[0] ?? null;
      if (old) for (const x of old.nodes) (x as ChildNode).remove();
      for (const x of nodes) this.el.insertBefore(x, after?.parentNode === this.el ? after : null);
      this.blocks[i] = { src: part, nodes };
    }
    for (const b of this.blocks.splice(i)) for (const x of b.nodes) (x as ChildNode).remove();
  }
}
