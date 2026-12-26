// Собирает интерфейс IDE в public/ide. Языки подсветки — отдельные файлы: браузер скачивает только нужный.
import { build } from 'esbuild';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const at = (p) => fileURLToPath(new URL(p, import.meta.url));
await rm(at('../public/ide'), { recursive: true, force: true });
await build({
  entryPoints: { app: at('src/main.ts') },
  outdir: at('../public/ide'),
  absWorkingDir: at('.'),
  bundle: true, splitting: true, format: 'esm', minify: true, target: 'es2022', charset: 'utf8',
  chunkNames: '[name]-[hash]', legalComments: 'none', logLevel: 'warning',
});
