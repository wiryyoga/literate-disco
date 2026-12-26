import { LanguageSupport, StreamLanguage, type StreamParser } from '@codemirror/language';
import { base, ext } from './api';

type Load = () => Promise<LanguageSupport | StreamParser<any>>;
const js = (config: { jsx?: boolean; typescript?: boolean }): Load => async () => (await import('@codemirror/lang-javascript')).javascript(config);
const cpp: Load = async () => (await import('@codemirror/lang-cpp')).cpp();
const html: Load = async () => (await import('@codemirror/lang-html')).html();
const yaml: Load = async () => (await import('@codemirror/lang-yaml')).yaml();
const xml: Load = async () => (await import('@codemirror/lang-xml')).xml();
const shell: Load = async () => (await import('@codemirror/legacy-modes/mode/shell')).shell;
const properties: Load = async () => (await import('@codemirror/legacy-modes/mode/properties')).properties;

const LANGS: [string, string, Load][] = [
  ['JavaScript', 'js mjs cjs jsx', js({ jsx: true })], ['TypeScript', 'ts mts cts', js({ typescript: true })], ['TypeScript JSX', 'tsx', js({ typescript: true, jsx: true })],
  ['HTML', 'html htm vue svelte', html], ['CSS', 'css', async () => (await import('@codemirror/lang-css')).css()],
  ['SCSS', 'scss sass', async () => (await import('@codemirror/legacy-modes/mode/css')).sCSS], ['Less', 'less', async () => (await import('@codemirror/legacy-modes/mode/css')).less],
  ['JSON', 'json jsonc json5 webmanifest map', async () => (await import('@codemirror/lang-json')).json()],
  ['Python', 'py pyw pyi', async () => (await import('@codemirror/lang-python')).python()], ['Markdown', 'md markdown mdx', async () => (await import('@codemirror/lang-markdown')).markdown()],
  ['SQL', 'sql', async () => (await import('@codemirror/lang-sql')).sql()], ['XML', 'xml svg plist xsl', xml], ['YAML', 'yml yaml', yaml],
  ['PHP', 'php', async () => (await import('@codemirror/lang-php')).php()], ['Java', 'java', async () => (await import('@codemirror/lang-java')).java()],
  ['C++', 'c h cc cpp cxx hpp hh ino', cpp], ['Rust', 'rs', async () => (await import('@codemirror/lang-rust')).rust()], ['Go', 'go', async () => (await import('@codemirror/lang-go')).go()],
  ['Shell', 'sh bash zsh bashrc profile', shell], ['Ruby', 'rb', async () => (await import('@codemirror/legacy-modes/mode/ruby')).ruby], ['Lua', 'lua', async () => (await import('@codemirror/legacy-modes/mode/lua')).lua],
  ['C#', 'cs', async () => (await import('@codemirror/legacy-modes/mode/clike')).csharp], ['Kotlin', 'kt kts', async () => (await import('@codemirror/legacy-modes/mode/clike')).kotlin],
  ['Swift', 'swift', async () => (await import('@codemirror/legacy-modes/mode/swift')).swift], ['TOML', 'toml', async () => (await import('@codemirror/legacy-modes/mode/toml')).toml],
  ['PowerShell', 'ps1', async () => (await import('@codemirror/legacy-modes/mode/powershell')).powerShell], ['Diff', 'diff patch', async () => (await import('@codemirror/legacy-modes/mode/diff')).diff],
  ['Config', 'ini conf cfg properties env', properties],
];
const byExt = new Map(LANGS.flatMap(([name, exts, load]) => exts.split(' ').map((e) => [e, { name, load }] as const)));

export function languageOf(path: string): { name: string; load: () => Promise<LanguageSupport> } | null {
  const file = base(path).toLowerCase();
  const found = file === 'dockerfile' || file.startsWith('dockerfile.')
    ? { name: 'Dockerfile', load: async () => (await import('@codemirror/legacy-modes/mode/dockerfile')).dockerFile }
    : byExt.get(file.startsWith('.env') ? 'env' : ext(file));
  if (!found) return null;
  return { name: found.name, load: async () => { const x = await found.load(); return x instanceof LanguageSupport ? x : new LanguageSupport(StreamLanguage.define(x)); } };
}
